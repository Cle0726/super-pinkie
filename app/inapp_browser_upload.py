"""WebView2 file selection. Never serialize a local path into page JavaScript."""
import json
import threading
import time


def upload(host, tab, body, deadline):
    def cdp(method, **params):
        return host._cdp(tab, method, params, deadline)

    frame = cdp("Page.getFrameTree")["frameTree"]["frame"]["id"]
    context = cdp("Page.createIsolatedWorld", frameId=frame, worldName="pinkie-desk")["executionContextId"]
    args = {key: body[key] for key in ("ref", "selector", "name", "drop", "origin", "items", "directory") if key in body}
    selector = "globalThis.__pinkieBrowserControl.fileTarget(" + json.dumps(args) + ")"
    group = "pinkie-upload"
    receiver = None
    chosen = threading.Event()
    choices = []

    def selected(_, event):
        choices.append(json.loads(str(event.ParameterObjectAsJson)))
        chosen.set()

    def listen():
        nonlocal receiver
        receiver = tab.core.GetDevToolsProtocolEventReceiver("Page.fileChooserOpened")
        receiver.DevToolsProtocolEventReceived += selected

    def detach():
        receiver.DevToolsProtocolEventReceived -= selected

    def call(node, expression):
        result = cdp("Runtime.callFunctionOn", objectId=node, returnByValue=True,
                     functionDeclaration="function(){return " + expression + "}")
        if "exceptionDetails" in result:
            raise RuntimeError("页面已变化，停止上传。")
        return result["result"].get("value")

    def plan(node):
        value = call(node, "globalThis.__pinkieBrowserControl.filePlan(this," + json.dumps(args) + ")")
        if not value or value.get("reason"):
            raise RuntimeError((value or {}).get("reason") or "无法核对上传控件。")
        return value

    def resolve(backend):
        return cdp("DOM.resolveNode", backendNodeId=backend, executionContextId=context,
                   objectGroup=group)["object"]["objectId"]

    try:
        # Legacy snapshot refs live in the page world. Resolve once, then use the isolated world.
        legacy = bool(args.get("ref") and not tab.desk)
        init = host.control_js + "\n;true"
        cdp("Runtime.evaluate", expression=init, contextId=context)
        result = cdp("Runtime.evaluate", expression=selector, objectGroup=group,
                     **({} if legacy else {"contextId": context}))
        node = result["result"].get("objectId")
        if not node or "exceptionDetails" in result:
            raise RuntimeError("找不到唯一上传控件，请重新观察。")
        if legacy:
            node = resolve(cdp("DOM.describeNode", objectId=node)["node"]["backendNodeId"])
        details = plan(node)
        if details["mode"] == "chooser":
            cdp("Page.enable")
            host._on_ui(listen)
            cdp("Page.setInterceptFileChooserDialog", enabled=True)
            cdp(
                "Runtime.callFunctionOn", objectId=node, functionDeclaration="function(){this.click()}", userGesture=True)
            if not chosen.wait(min(2, max(0, deadline-time.monotonic()))) or len(choices) != 1:
                raise RuntimeError("没有唯一的文件选择请求，停止上传。")
            node = resolve(choices[0]["backendNodeId"])
            if plan(node)["mode"] != "input":
                raise RuntimeError("未找到文件输入框。")
        if details["mode"] == "drop":
            for kind in ("dragEnter", "dragOver", "drop"):
                cdp("Input.dispatchDragEvent", type=kind, x=details["x"], y=details["y"],
                    data={"items": [], "files": body["files"], "dragOperationsMask": 1})
        else:
            cdp("DOM.setFileInputFiles", objectId=node, files=body["files"])
        time.sleep(.25)
        return call(node, "globalThis.__pinkieBrowserControl.fileReceipt(this)")
    except RuntimeError as error:
        if str(error)[:1] and "\u4e00" <= str(error)[0] <= "\u9fff" and "\\" not in str(error):
            raise
        raise RuntimeError("上传状态不确定，请先核对页面，勿重复提交。") from None
    except Exception:
        raise RuntimeError("上传状态不确定，请先核对页面，勿重复提交。") from None
    finally:
        try:
            if receiver is not None:
                try:
                    cdp("Page.setInterceptFileChooserDialog", enabled=False)
                finally:
                    host._on_ui(detach)
        finally:
            cdp("Runtime.releaseObjectGroup", objectGroup=group)
