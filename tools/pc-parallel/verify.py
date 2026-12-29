"""Offline receipt check. Reads only downloaded synthetic test artifacts."""
from collections import defaultdict
import json
from pathlib import Path
from statistics import median
import sys


def verify(group, root):
    tasks = defaultdict(list)
    totals = dict(typed=0, switches=0, samples=0, rounds=0)
    errors = []
    for i in range(5):
        p = root/f"round-{i}.json"
        if not p.is_file():
            errors.append(f"missing {p.name}")
            continue
        data = json.loads(p.read_text(encoding="utf-8"))
        pads = data["pads"]
        samples = data["cursor"]
        valid = (data["ok"] and not data["faults"] and data["actual"] == data["expected"]
                 and data["typed"] == len(samples) >= 200 and len(data["events"]) >= 2
                 and all(h in pads for t,h in data["events"])
                 and all([x,y]==[130+(j*43)%450,225+(j*23)%180] for j,(_,x,y) in enumerate(samples)))
        if not valid:
            errors.append(f"round {i}: user or task mismatch")
        totals["typed"] += data["typed"]
        totals["switches"] += len(data["events"])
        totals["samples"] += len(samples)
        totals["rounds"] += int(valid)
        for op in data["tasks"]:
            name = op["name"]
            matched = not op.get("error") and op.get("actual")==op.get("requested")
            if group in ("webview2","chromium") and name=="wheel":
                try:
                    delta = abs(float(op["actual"])-120)
                    matched = op["requested"]=="120" and delta<=.00001 and op["error"]==delta
                except (KeyError,TypeError,ValueError):
                    matched = False
            if not op["ok"] or not matched:
                errors.append(f"round {i}: {name} readback")
            receipt = op.get("receipt",{})
            if group=="unsupported":
                if receipt.get("reason")!="background_unsupported" or receipt.get("sent")!=(name=="no-scroll"):
                    errors.append(f"round {i}: {name} rejection")
            elif group in ("webview2","chromium"):
                if receipt.get("engine")!=group or not receipt.get("background"):
                    errors.append(f"round {i}: {name} engine")
            elif not (op.get("covered") and receipt.get("confirmed") and receipt.get("sent")):
                errors.append(f"round {i}: {name} coverage")
            prefix = f"{i}-" if group in ("webview2","chromium") else f"{i}-{name}-"
            for suffix in ("before","after"):
                shot = root/(prefix+suffix+".png")
                if not shot.exists() or not shot.read_bytes().startswith(b"\x89PNG"):
                    errors.append(f"round {i}: {name} {suffix}")
            tasks[name].append(op.get("ms",0))
    expected = dict(edit="type select caret left", transform="move resize", canvas="click line wheel slider",
                    unsupported="shell-drop notepad-right-drag no-scroll",
                    webview2="sort slider divider canvas timeline text shortcut right wheel")
    expected["chromium"] = expected["webview2"]
    for name in expected[group].split():
        if len(tasks[name])!=5:
            errors.append(f"{name}: incomplete")
    return dict(**totals, errors=errors, medianMs={k:median(v) for k,v in tasks.items() if v})


if __name__=="__main__":
    root = Path(sys.argv[1])
    summary = {g:verify(g,root/g) for g in ("webview2","chromium","edit","canvas","transform","unsupported")}
    (root/"summary.json").write_text(json.dumps(summary,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(summary,indent=2))
    sys.exit(any(r["errors"] for r in summary.values()))
