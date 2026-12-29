"""Bounded mouse gestures on the existing, session-owned WebView2 surface only."""
import json
import time


def drag(host, tab, body, plan, deadline, identity):
    """One bounded gesture, confined to this WebView2. Never leave a down across requests."""
    hold, duration = body.get("holdMs", 0), body.get("durationMs", 320)
    if (type(hold) is not int or not 0 <= hold <= 5000 or
            type(duration) is not int or not 100 <= duration <= 1500 or
            body.get("button", "left") != "left" or "hold_ms" in body or
            (hold and body.get("action") != "drag")):
        raise ValueError("拖动只支持左键，holdMs 为 0–5000，durationMs 为 100–1500 毫秒。")
    core, nav, task = identity
    x, y, to = plan["x"], plan["y"], plan["to"]
    last = (x, y)
    pressed = False

    def check():
        if task:
            task.check()
        if (tab.core is not core or tab.nav_id != nav or tab.desk is not task or
                body.get("id") in host.cancelled or time.monotonic() >= deadline or
                (task and (task.interrupted or task.dialog))):
            raise RuntimeError("拖动中断，请先观察网页，不要重复提交。")

    def send(kind, point):
        # Only the matching up may bypass cancellation, never another move.
        up = kind == "mouseReleased"
        moving = kind == "mouseMoved"
        payload = json.dumps({"type": kind, "x": point[0], "y": point[1],
                              "button": "none" if moving and not pressed else "left",
                              "buttons": 0 if up or (moving and not pressed) else 1,
                              "clickCount": 0 if moving else 1})

        def issue():
            nonlocal pressed, last
            if not up:
                check()
            if core is None or tab.core is not core:
                raise RuntimeError("原网页内核已断开，未向新页面发送操作。")
            pending = core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", payload)
            last = point
            if not moving:
                pressed = not up
            return pending
        pending = host._on_ui(issue)
        host._await(pending, 1.0 if up else max(.1, deadline - time.monotonic()))

    def wait_until(end):
        while True:
            check()
            remaining = end - time.monotonic()
            if remaining <= 0:
                return
            time.sleep(min(.025, remaining))

    def stable():
        check()
        state = host._run_control(tab, {**body, "action": "drag-check", "plan": plan}, deadline)
        if not state.get("stable"):
            raise RuntimeError("拖动目标已变化，请重新观察。")

    send("mouseMoved", last)
    if hold:
        stable()  # Hover can change hit testing before the press.
    if time.monotonic() + (hold + duration) / 1000 >= deadline:
        raise TimeoutError("剩余时间不足，尚未按下。")
    try:
        send("mousePressed", last)
        until = time.monotonic() + hold / 1000
        if hold:
            while time.monotonic() < until:
                host._show_pointer(tab, x, y, "drag", plan.get("rect"), "按住")
                wait_until(min(until, time.monotonic() + .8))
            stable()
        host._show_pointer(tab, x, y, "drag", plan.get("rect"), "拖动")
        start, steps = time.monotonic(), min(60, max(6, round(duration / 20)))
        for i in range(1, steps + 1):
            t = i / steps
            wait_until(start + duration * t / 1000)
            send("mouseMoved", (x + (to["x"] - x) * t, y + (to["y"] - y) * t))
            if i % 2 == 0 or i == steps:
                host._show_pointer(tab, *last, "drag", None, "拖动")
        check()
    finally:
        if pressed:
            send("mouseReleased", last)


def independent(host, tab, body, deadline):
    """Execute the guarded isolated-world plan on the original WebView only."""
    core, nav, task = tab.core, tab.nav_id, tab.desk
    op = body["action"]
    plan = host._retrying(tab, dict(body, action="independent-input", operation=op), deadline, body.get("id"))
    if plan.get("reason") or not plan.get("events"):
        raise RuntimeError(plan.get("reason") or "网页输入目标无效。")

    def check():
        task.check()
        if (tab.core is not core or tab.desk is not task or nav != tab.nav_id or task.interrupted
                or task.dialog or time.monotonic() >= deadline or body.get("id") in host.cancelled):
            raise RuntimeError("网页已变化或操作已取消，请核实后再继续。")

    check()
    if time.monotonic() + sum(e.get("wait", 0) for e in plan["events"])/1000 >= deadline:
        raise TimeoutError("剩余时间不足，未发送网页输入。")

    def send(event, cleanup=False):
        method = event["method"]
        if method not in ("dispatchMouseEvent", "dispatchDragEvent", "dispatchKeyEvent", "insertText"):
            raise RuntimeError("不支持此网页输入。")

        def issue():
            nonlocal release
            if not cleanup:
                check()
            if tab.core is not core:
                raise RuntimeError("原网页已断开。")
            pending = core.CallDevToolsProtocolMethodAsync("Input." + method, json.dumps(event["params"]))
            if event["params"].get("type") != "dragOver":
                release = event.get("release")
            return pending
        host._await(host._on_ui(issue), 1 if cleanup else max(.1, deadline - time.monotonic()))

    release = None
    try:
        for event in plan["events"]:
            check()
            if "wait" in event:
                until = time.monotonic() + event["wait"]/1000
                while time.monotonic() < until:
                    check()
                    time.sleep(max(0, min(.025, until-time.monotonic())))
                if event.get("stable") and not host._run_control(
                        tab, dict(body, action="drag-check", plan=plan["plan"]), deadline).get("stable"):
                    raise RuntimeError("拖动目标已变化，请重新观察。")
                continue
            send(event)
    finally:
        if release and tab.core is core:
            send(release, True)
    check()
    if op == "type":
        value = host._run_control(tab, dict(action="input-check", ref=plan["ref"], text=body["text"]), deadline)
        if not value.get("verified"):
            raise RuntimeError("未核对到预期文本，请先观察网页，不重发。")
    return {"input": "cdp", "dispatched": op, "verified": op == "type"}
