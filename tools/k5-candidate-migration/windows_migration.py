"""Run known signed Windows portable packages through isolated K5 backup/install/restore."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
from urllib.request import ProxyHandler, build_opener


OLD = "b0b2c7b2a6a3c395a25d1618dafa2327392ba156"
NEW = os.environ.get("PINKIE_EXPECTED_COMMIT", "")
NEW_VERSION = os.environ.get("PINKIE_EXPECTED_VERSION", "")
OLD_CORE_VERSION = "2027.1.1"
CORE = "d131a83d6aa352a02aaef6e1b08edb41300046c54f330ba026925022ed660b5b"
_MANIFEST = json.loads((Path(__file__).resolve().parents[2] / "core-manifest.json").read_text(encoding="utf-8-sig"))["cle"]
NEW_CORE_VERSION = _MANIFEST["version"]
NEW_CORE = _MANIFEST["sha256"]
ZIP_HASH = os.environ.get("PINKIE_EXPECTED_CANDIDATE_SHA", "")
PORT = 5250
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


def fail_port():
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", PORT))
    finally:
        s.close()


class Probe:
    def __init__(self, case, name):
        self.case = case.resolve(strict=True)
        runner_temp = Path(os.environ["RUNNER_TEMP"]).resolve(strict=True)
        if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true" or not self.case.is_relative_to(runner_temp):
            raise RuntimeError("Only run under RUNNER_TEMP on a disposable Windows Actions runner")
        if len(NEW) != 40 or len(ZIP_HASH) != 64 or not NEW_VERSION:
            raise RuntimeError("Expected immutable candidate identity")
        self.root = self.case / "work" / name
        self.root.mkdir()
        self.app = self.root / "app"
        self.home = self.root / "home"
        self.cfg = self.home / ".openclaw"
        self.config = self.cfg / "openclaw.json"
        self.state = self.root / "state"
        self.src = self.case / "work/k5-src"
        self.out = self.case / "evidence" / name
        self.out.mkdir()
        self.env = {k: os.environ[k] for k in ("SYSTEMROOT", "WINDIR", "COMSPEC", "PATH", "PATHEXT") if k in os.environ}
        dirs = dict(HOME=self.home, USERPROFILE=self.home, LOCALAPPDATA=self.root/"local",
                    APPDATA=self.root/"roam", TEMP=self.root/"temp", TMP=self.root/"temp",
                    OPENCLAW_STATE_DIR=self.cfg, PINKIE_STATE_ROOT=self.state)
        for d in dirs.values():
            d.mkdir(exist_ok=True, parents=True)
        self.env.update({k: str(v) for k, v in dirs.items()})
        self.env.update(OPENCLAW_CONFIG_PATH=str(self.config), PYTHONUTF8="1", NO_PROXY="*",
                        OPENCLAW_NO_AUTO_UPDATE="1", OPENCLAW_SKIP_CHANNELS="1",
                        OPENCLAW_DISABLE_BONJOUR="1", PINKIE_MANAGED_GATEWAY="1",
                        PINKIE_RUNTIME_CONFIG_SCHEMA="2026.7", CLE_KK_LOCAL_UNRESTRICTED="1",
                        PINKIE_GATEWAY_URL=f"http://127.0.0.1:{PORT}/",
                        OPENCLAW_GATEWAY_PORT=str(PORT), CLE_ISO_ROOT=str(self.root),
                        CLE_APP_DIR=str(self.app), CLE_CONFIG_DIR=str(self.cfg),
                        CLE_BACKUP_DIR=str(self.root/"bak"), CLE_REG_FILE=str(self.root/"registry.json"),
                        CLE_SCHTASKS=str(self.root/"fixture_schtasks.py"),
                        FAKE_SCHTASKS_DB=str(self.root/"tasks.json"),
                        FAKE_SCHTASKS_LOG=str(self.out/"tasks.log"))
        fixture=self.src/"tests/cle_pkg_win_test.py"
        fake=fixture.read_text(encoding="utf-8").split("FAKE_SCHTASKS = ",1)[1].split("'''",2)[1]
        put(self.root/"fixture_schtasks.py",fake)
        put_json(self.root/"registry.json", {})
        put_json(self.root/"tasks.json", {})
        self.pkg = self.case/"artifacts/original/candidate-portable.zip"
        self.report={}

    def cmd(self, tag, args, timeout=100):
        result = subprocess.run([str(a) for a in args], cwd=self.root, env=self.env, timeout=timeout,
                                capture_output=True, encoding="utf-8", errors="replace",
                                creationflags=subprocess.CREATE_NO_WINDOW)
        put(self.out/(tag+".log"),result.stdout+"\n"+result.stderr)
        if result.returncode:
            raise RuntimeError(f"{tag} failed: {result.returncode}; see local evidence")
        return result.stdout

    def command(self):
        r=self.app/"_internal/runtime"
        node,entry=r/"bin/node.exe",r/"node_modules/openclaw/openclaw.mjs"
        self.env.update(OPENCLAW_ROOT=str(entry.parent),PINKIE_NODE_BIN=str(node),
                        PINKIE_OPENCLAW_ENTRY=str(entry),
                        PINKIE_MANAGED_SKILLS_DIR=str(r.parent/"bundled-skills"))
        assert node.is_file() and entry.is_file()
        return [node,entry]

    def setup(self,name):
        internal=self.app/"_internal"
        self.command()
        for svc in ("context","mode-architecture","first-person-renderer","project-scope"):
            self.cmd(f"{name}-setup-{svc}",[sys.executable,internal/"services"/svc/"setup.py"])

    def seed(self, *, port=PORT):
        w=self.cfg/"workspace"
        ad=self.cfg/"agents/main/sessions"
        sid="50a1a533-2af4-487d-af44-6fc24289b005"
        ts=int(time.time()*1000)
        put_json(self.config,{"gateway":{"mode":"local","bind":"loopback","port":port,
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
        info=json_read(self.app/"_internal/build-info.json")
        assert info["commit"]==expected and info["guard"] is True and info["channel"]=="release",info
        assert info["version"] == (NEW_VERSION if label == "new" else "2.5.56"), info
        expected_core = ("cle", NEW_CORE_VERSION, NEW_CORE) if label == "new" else ("cle", OLD_CORE_VERSION, CORE)
        assert (info["core"],info["coreVersion"],info["coreSha256"])==expected_core,info
        checkout=self.command()
        # Verify with the repository's trusted guard implementation rather
        # than trusting the metadata inside the package alone.
        script = ("import {pathToFileURL} from 'node:url';"
                  "const [file,dir]=process.argv.slice(1);process.argv[1]='-e';"
                  "const {bundleTrust}=await import(pathToFileURL(file).href);"
                  "const r=bundleTrust(dir,{});"
                  "if(!r.ok || r.how!=='manifest')process.exit(1);")
        self.cmd(label+"-signature", [checkout[0], "--input-type=module", "-e", script,
                                      self.src/"installer/guard/guard.mjs", self.app/"_internal"])
        fingerprint={str(f.relative_to(self.root)):sha(f) for f in self.files}
        cfg=json_read(self.config)
        assert cfg["gateway"]["port"]==PORT
        put_json(self.out/(label+"-config.json"),cfg)
        fail_port()
        outcomes={}
        with (self.out/(label+"-gateway.log")).open("wb") as log:
            p=subprocess.Popen([str(a) for a in [*checkout,"gateway","run","--port",PORT,"--bind","loopback"]],
                               env=self.env,cwd=self.root,stderr=subprocess.STDOUT,stdout=log,
                               creationflags=subprocess.CREATE_NO_WINDOW)
            try:
                until=time.monotonic()+300
                while time.monotonic()<until:
                    if p.poll() is not None:
                        raise RuntimeError(f"{label}: gateway exited {p.returncode}")
                    try:
                        with HTTP.open(f"http://127.0.0.1:{PORT}/healthz",timeout=2) as res:
                            if res.status==200:
                                break
                    except OSError:
                        time.sleep(.5)
                else:
                    raise RuntimeError(f"{label}: isolated gateway not healthy")
                def rpc(method, params, expected_strings):
                    args=[*checkout,"gateway","call",method,"--url",f"ws://127.0.0.1:{PORT}","--token",TOK,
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
        self.report[label]={"commit":expected,"version":info.get("version"),"core":info.get("core"),"hashes":fingerprint,"readouts":outcomes}
        put_json(self.out/"report.json",self.report)
        if not all(outcomes.values()):
            raise RuntimeError(f"{label}: failed runtime evidence: {outcomes}")
        print(label,outcomes,flush=True)

    def run(self):
        fail_port()
        assert sha(self.pkg)==ZIP_HASH
        self.report["candidate_sha256"] = ZIP_HASH
        old=self.case/"work/w0"/"超級碧琪"
        old.rename(self.app)
        self.seed()
        self.setup("old")
        self.read_phase("old",OLD)
        pkg=self.src/"tools/cle-pkg-win/cle_pkg.py"
        self.cmd("backup",[sys.executable,pkg,"backup-current","--yes"],480)
        self.cmd("install",[sys.executable,pkg,"install-cle","--pkg",self.pkg,"--yes"],480)
        self.setup("new")
        self.read_phase("new",NEW)
        self.cmd("restore",[sys.executable,pkg,"restore","--yes"],480)
        self.read_phase("restored",OLD)
        for a,b in (("old","new"),("old","restored")):
            self.report[a+"->"+b]={ "data_hashes_equal":self.report[a]["hashes"]==self.report[b]["hashes"],
                "config_diff":structural_diff(json_read(self.out/(a+"-config.json")),json_read(self.out/(b+"-config.json")))}
        put_json(self.out/"report.json",self.report)
        assert self.report["old->new"]["data_hashes_equal"]
        assert self.report["old->restored"]["data_hashes_equal"]
        assert not self.report["old->restored"]["config_diff"]
        print("three candidate-specific stages read all fixture data; review package-changed config fields",flush=True)


if __name__ == "__main__":
    p=argparse.ArgumentParser()
    p.add_argument("case",type=Path)
    p.add_argument("--run-name", choices=("w1","w2","w3"),default="w1")
    a=p.parse_args()
    Probe(a.case,a.run_name).run()
