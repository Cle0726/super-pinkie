"""Run known signed macOS release packages through isolated K5 backup/install/restore."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import ProxyHandler, build_opener


OLD = "b0b2c7b2a6a3c395a25d1618dafa2327392ba156"
NEW = os.environ.get("PINKIE_EXPECTED_COMMIT", "b860be60daa45f32fa79435317a693c1efcbef81")
OLD_CORE_VERSION = "2027.1.1"
CORE = "d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b"
_MANIFEST = json.loads((Path(__file__).resolve().parents[2] / "core-manifest.json").read_text(encoding="utf-8-sig"))["cle"]
NEW_CORE_VERSION = _MANIFEST["version"]
NEW_CORE = _MANIFEST["sha256"]
# The release under test names itself; only the old baseline stays pinned.
NEW_VERSION = (Path(__file__).resolve().parents[2] / "VERSION").read_text(encoding="utf-8").strip()
PORT = 5255
PHASE_PORT = {"old": PORT, "new": PORT + 1, "restored": PORT + 2}
TOK = "pinkie-k5-isolated-synthetic-only-token"
KEY = "agent:main:k5-isolated-6d51"
TEXT = "K5 synthetic history 6d51"
MEMORY = "K5 synthetic durable memory 6d51"
STYLE = "K5 synthetic custom style 6d51"
MODEL = "k5fixture/k5-model"
SKILL = "k5-fixture-skill"
CONNECTOR = "k5-fixture-connector"
HTTP = build_opener(ProxyHandler({}))


def json_read(p):
    return json.loads(p.read_text(encoding="utf-8-sig"))


def put(p, data):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(data, encoding="utf-8")


def put_json(p, v):
    put(p, json.dumps(v, ensure_ascii=False, indent=2) + "\n")


def sha(p):
    with p.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def structural_diff(a, b, trail=""):
    if isinstance(a, dict) and isinstance(b, dict):
        out = []
        for k in sorted(a.keys() | b.keys()):
            child = trail + "/" + str(k).replace("~", "~0").replace("/", "~1")
            if k not in a:
                out.append({"path": child, "change": "added"})
            elif k not in b:
                out.append({"path": child, "change": "removed"})
            else:
                out += structural_diff(a[k], b[k], child)
        return out
    return [] if a == b else [{"path": trail, "change": "modified"}]


def fail_port(port):
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", port))
    finally:
        s.close()



class Probe:
    def __init__(self, root, source, old_zip, new_zip):
        self.root = root.resolve(strict=True)
        if sys.platform != "darwin" or os.environ.get("GITHUB_ACTIONS") != "true":
            raise RuntimeError("Only run on an isolated macOS Actions runner")
        if len(NEW) != 40 or any(c not in "0123456789abcdef" for c in NEW):
            raise RuntimeError("Expected an immutable candidate commit")
        self.root.relative_to(Path(os.environ["RUNNER_TEMP"]).resolve(strict=True))
        self.src = source.resolve(strict=True)
        self.apps = self.root / "apps"
        self.app = self.apps / "超級碧琪.app"
        self.home = self.root / "home"
        self.cfg = self.home / ".openclaw"
        self.config = self.cfg / "openclaw.json"
        self.state = self.root / "state"
        self.out = self.root / "private-evidence"
        self.receipt = self.root / "receipt.json"
        self.old_zip, self.new_zip = old_zip.resolve(strict=True), new_zip.resolve(strict=True)
        self.report = {"status": "not_passed"}
        for path in (self.apps, self.cfg, self.state, self.out, self.root / "tmp", self.root / "tools", self.root / "new"):
            path.mkdir(parents=True, exist_ok=True)
        assert not self.app.exists(), "Never overwrite a test root"
        self.env = {
            "PATH": os.environ["PATH"], "LANG": "en_US.UTF-8", "PYTHONUTF8": "1",
            "HOME": str(self.home), "TMPDIR": str(self.root / "tmp"),
            "OPENCLAW_STATE_DIR": str(self.cfg), "OPENCLAW_CONFIG_PATH": str(self.config),
            "PINKIE_STATE_ROOT": str(self.state), "PINKIE_GATEWAY_URL": f"http://127.0.0.1:{PORT}/",
            "OPENCLAW_GATEWAY_PORT": str(PORT), "OPENCLAW_NO_AUTO_UPDATE": "1",
            "OPENCLAW_SKIP_CHANNELS": "1", "OPENCLAW_DISABLE_BONJOUR": "1", "NO_PROXY": "*",
            "PINKIE_MANAGED_GATEWAY": "1", "CLE_KK_LOCAL_UNRESTRICTED": "1",
            "PINKIE_RUNTIME_CONFIG_SCHEMA": "2026.7",
            "CLE_ISO_ROOT": str(self.root), "CLE_APP_DIR": str(self.apps),
            "CLE_AGENTS_DIR": str(self.home / "Library/LaunchAgents"), "CLE_BACKUP_DIR": str(self.root / "backups"),
            "CLE_PKG": str(self.root / "new/超級碧琪.app"),
        }
        # No system LaunchAgents are queried, stopped, or created. The only
        # app launches in this test are explicitly owned gateway children.
        wrappers = {
            "CLE_LAUNCHCTL": ("qa-launchctl", "exit 0"),
            "CLE_PGREP": ("qa-pgrep", "exit 1"),
            "CLE_CODESIGN": ("qa-verify-signature", 'exec /usr/bin/codesign "$@"'),
        }
        for var, (name, line) in wrappers.items():
            path = self.root / "tools" / name
            put(path, "#!/bin/sh\n" + line + "\n")
            path.chmod(0o700)
            self.env[var] = str(path)

    def command(self):
        r = self.app / "Contents/Resources/SuperPinkie/runtime"
        node, entry = r / "bin/node", r / "openclaw/openclaw.mjs"
        self.env.update(OPENCLAW_ROOT=str(entry.parent), PINKIE_NODE_BIN=str(node),
                        PINKIE_OPENCLAW_ENTRY=str(entry),
                        PINKIE_MANAGED_SKILLS_DIR=str(r.parent / "bundled-skills"))
        assert node.is_file() and entry.is_file()
        return [node, entry]

    def setup(self, name):
        self.command()
        r = self.app / "Contents/Resources/SuperPinkie"
        for svc in ("context", "mode-architecture", "first-person-renderer", "project-scope"):
            self.cmd(f"{name}-setup-{svc}", [sys.executable, r / "services" / svc / "setup.py"])

    def cmd(self, tag, args, timeout=100):
        result = subprocess.run([str(a) for a in args], cwd=self.root, env=self.env, timeout=timeout,
                                capture_output=True, encoding="utf-8", errors="replace",
                                creationflags=0)
        put(self.out/(tag+".log"),result.stdout+"\n"+result.stderr)
        if result.returncode:
            raise RuntimeError(f"{tag} failed: {result.returncode}; see local evidence")
        return result.stdout

    def seed(self):
        w=self.cfg/"workspace"
        ad=self.cfg/"agents/main/sessions"
        sid="50a1a533-2af4-487d-af44-6fc24289b005"
        ts=int(time.time()*1000)
        put_json(self.config,{"gateway":{"mode":"local","bind":"loopback","port":PORT,
                                          "auth":{"mode":"token","token":TOK}},
            "agents":{"defaults":{"workspace":str(w),"model":{"primary":MODEL},"memorySearch":{"enabled":False}}},
            "models":{"mode":"merge","providers":{"k5fixture":{"baseUrl":"http://127.0.0.1:9/v1","api":"openai-completions",
                "apiKey":"fixture-not-a-credential","models":[{"id":"k5-model","name":"K5 Model"}]}}},
            "mcp":{"servers":{CONNECTOR:{"transport":"streamable-http","url":"http://127.0.0.1:9/mcp","enabled":False}}}})
        transcript=ad/(sid+".jsonl")
        stamp="2026-12-11T00:00:00.000Z"
        put(transcript,"\n".join(json.dumps(row) for row in [
            {"type":"session","version":3,"id":sid,"timestamp":stamp,"cwd":str(w)},
            {"type":"message","id":"a5000001","parentId":None,"timestamp":stamp,
             "message":{"role":"user","content":[{"type":"text","text":TEXT}],"timestamp":ts}}
        ])+"\n")
        index=ad/"sessions.json"
        put_json(index,{KEY:{"sessionId":sid,"updatedAt":ts,"sessionFile":str(transcript)}})
        mem=w/"MEMORY.md"
        skill=w/"skills"/SKILL/"SKILL.md"
        prefs=self.state/"sessions/prefs.json"
        put(mem,"# Memory\n\n"+MEMORY+"\n")
        put(skill,"---\nname: "+SKILL+"\ndescription: Synthetic migration probe skill\n---\n\nNo action.\n")
        put_json(prefs,{"global":{"defaultStyle":"concise","customStyle":STYLE}})
        self.files=[transcript,index,mem,skill,prefs]

    def read_phase(self, label, expected):
        port = PHASE_PORT[label]
        info=json_read(self.app/"Contents/Resources/SuperPinkie/build-info.json")
        assert info["commit"]==expected and info["guard"] is True and info["channel"]=="release",info
        assert info["version"] == (NEW_VERSION if label == "new" else "2.5.56"), info
        expected_core = ("cle", NEW_CORE_VERSION, NEW_CORE) if label == "new" else ("cle", OLD_CORE_VERSION, CORE)
        assert (info["core"],info["coreVersion"],info["coreSha256"])==expected_core,info
        checkout=self.command()
        fingerprint={str(f.relative_to(self.root)):sha(f) for f in self.files}
        cfg=json_read(self.config)
        assert cfg["gateway"]["port"]==PORT
        put_json(self.out/(label+"-config.json"),cfg)
        # A previous phase's closed TCP connections can still be in TIME_WAIT
        # on macOS. Use a distinct loopback listener per phase without changing
        # the persisted fixture config or connecting to a formal service.
        fail_port(port)
        self.env["OPENCLAW_GATEWAY_PORT"] = str(port)
        self.env["PINKIE_GATEWAY_URL"] = f"http://127.0.0.1:{port}/"
        outcomes={}
        with (self.out/(label+"-gateway.log")).open("wb") as log:
            p=subprocess.Popen([str(a) for a in [*checkout,"gateway","run","--port",port,"--bind","loopback"]],
                               env=self.env,cwd=self.root,stderr=subprocess.STDOUT,stdout=log,
                               creationflags=0)
            try:
                until=time.monotonic()+300
                while time.monotonic()<until:
                    if p.poll() is not None:
                        raise RuntimeError(f"{label}: gateway exited {p.returncode}")
                    try:
                        with HTTP.open(f"http://127.0.0.1:{port}/healthz",timeout=2) as res:
                            if res.status==200:
                                break
                    except OSError:
                        time.sleep(.5)
                else:
                    raise RuntimeError(f"{label}: isolated gateway not healthy")
                def rpc(method, params, expected_strings):
                    args=[*checkout,"gateway","call",method,"--url",f"ws://127.0.0.1:{port}","--token",TOK,
                          "--params",json.dumps(params),"--timeout",90000,"--json"]
                    text=self.cmd(label+"-"+method,args,185)
                    outcomes[method]=all(s in text for s in expected_strings)
                rpc("sessions.list",{},[KEY])
                rpc("chat.history",{"sessionKey":KEY},[TEXT])
                rpc("pinkie.prefs.get",{},["concise",STYLE])
                rpc("agents.files.get",{"agentId":"main","name":"MEMORY.md"},[MEMORY])
                rpc("pinkie.modelSetup.list",{},["k5fixture","k5-model"])
                rpc("pinkie.connectors.list",{},[CONNECTOR,"streamable-http"])
                outcomes["skills list"]=SKILL in self.cmd(label+"-skills",[*checkout,"skills","list","--json"],185)
            finally:
                if p.poll() is None:
                    p.terminate()
                    p.wait(timeout=35)
        with socket.socket() as probe:
            probe.settimeout(2)
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                raise RuntimeError(f"{label}: isolated phase still has a listening port")
        self.report[label]={"commit":expected,"core":info.get("core"),"hashes":fingerprint,"readouts":outcomes}
        put_json(self.receipt,self.report)
        if not all(outcomes.values()):
            raise RuntimeError(f"{label}: failed runtime evidence: {outcomes}")
        print(label,outcomes,flush=True)


    def run(self):
        for port in PHASE_PORT.values():
            fail_port(port)
        assert sha(self.old_zip) == "cfcb82b6c4f94d7a0aa2de0694550d99b2d524e82bcaa8c9582cd7b64404128e"
        self.report["package_sha256"] = {"old": sha(self.old_zip), "candidate": sha(self.new_zip)}
        put_json(self.receipt, self.report)
        self.cmd("old-unpack", ["/usr/bin/ditto", "-x", "-k", self.old_zip, self.apps], 300)
        self.cmd("candidate-unpack", ["/usr/bin/ditto", "-x", "-k", self.new_zip, self.root / "new"], 300)
        pkg = Path(self.env["CLE_PKG"])
        r = pkg / "Contents/Resources/SuperPinkie"
        self.cmd("candidate-codesign", ["/usr/bin/codesign", "--verify", "--deep", "--strict", pkg], 120)
        proof = """
import assert from 'node:assert/strict';
import {bundleTrust} from './installer/guard/guard.mjs';
const t=bundleTrust(process.argv[1], {});
assert.equal(t.ok,true); assert.equal(t.how,'manifest');
assert.equal(t.manifest.commit,process.argv[2]);
"""
        # Run exactly the checked-out, pinned product's guard implementation.
        verify = subprocess.run([str(r/"runtime/bin/node"),"--input-type=module","-e",proof,str(r),NEW],
                                cwd=self.src, env=self.env, capture_output=True, timeout=60)
        if verify.returncode:
            raise RuntimeError("release guard manifest check failed")
        self.seed()
        self.setup("old")
        self.read_phase("old", OLD)
        self.package_tool("backup-current")
        self.package_tool("install-cle")
        self.setup("new")
        self.read_phase("new", NEW)
        self.package_tool("restore")
        self.read_phase("restored", OLD)
        for a, b in (("old","new"),("old","restored")):
            av = json_read(self.out / (a + "-config.json"))
            bv = json_read(self.out / (b + "-config.json"))
            self.report[a+"->"+b] = {
                "data_hashes_equal": self.report[a]["hashes"] == self.report[b]["hashes"],
                "config_diff": structural_diff(av,bv),
                "models_connectors_same": av.get("models") == bv.get("models") and av.get("mcp") == bv.get("mcp"),
            }
        put_json(self.receipt, self.report)
        for stage in ("old->new","old->restored"):
            diff = self.report[stage]
            assert diff["data_hashes_equal"] and diff["models_connectors_same"], stage
            assert all(x in (
                {"path": "/session", "change": "added"},
                {"path": "/session/reset/mode", "change": "added"},
                {"path": "/session/maintenance", "change": "added"},
                {"path": "/agents/list", "change": "modified"},
            ) for x in diff["config_diff"]), stage
        self.report["status"]="passed_isolated_candidate_migration"
        put_json(self.receipt, self.report)

    def package_tool(self, name):
        try:
            helpers = Path(__file__).resolve().parents[1] / "cle-pkg-mac"
            self.cmd(name, ["/bin/bash", helpers / (name+".sh"),"--yes"], 420)
        except RuntimeError:
            # Isolated tools receive an allowlisted environment and only the
            # synthetic profile. Never dump gateway logs or the profile.
            raw = (self.out / (name+".log")).read_text(encoding="utf-8", errors="replace")
            raw = raw.replace(str(self.root), "<fixture>").replace(str(self.src), "<source>")
            lines = raw.splitlines()
            for line in lines[-14:]:
                print("isolated package tool:", line[:400], flush=True)
            raise


def backup_probe(root, source):
    # Fail cheaply before signing/building 700 MB if the runner cannot back
    # up even a minimal disposable App with the same path and tools.
    for name in ("old-placeholder.zip","new-placeholder.zip"):
        put(root/name, "")
    probe=Probe(root, source, root/"old-placeholder.zip", root/"new-placeholder.zip")
    put_json(probe.app/"Contents/Resources/SuperPinkie/build-info.json",
             {"version":"2.5.56","channel":"release","commit":OLD,"core":"cle"})
    probe.package_tool("backup-current")


if __name__ == "__main__":
    parser=argparse.ArgumentParser()
    for flag in ("root","source"):
        parser.add_argument("--"+flag,type=Path,required=True)
    parser.add_argument("--old",type=Path)
    parser.add_argument("--candidate",type=Path)
    parser.add_argument("--backup-tool-probe",action="store_true")
    arg=parser.parse_args()
    if arg.backup_tool_probe:
        backup_probe(arg.root,arg.source)
    elif arg.old and arg.candidate:
        Probe(arg.root,arg.source,arg.old,arg.candidate).run()
    else:
        parser.error("--old and --candidate are required")
