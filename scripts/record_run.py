"""Records one full run through the fork bridge to web/public/fork-run.json, for the hosted page to replay."""
import json, time, urllib.request

B = "http://127.0.0.1:8787"
STEPS = ["wallet", "register", "deposit", "open", "plan", "act"]


def call(path, post=False):
    req = urllib.request.Request(B + path, method="POST" if post else "GET")
    return json.loads(urllib.request.urlopen(req, timeout=120).read())


def main():
    t0 = time.time()
    out = {"recorded_at": int(t0), "steps": [], "keeper": None}
    close_at = 0
    for s in STEPS:
        r = call(f"/step/{s}", post=True)
        close_at = r["run"].get("close_at") or close_at
        r["run"] = {"close_at": r["run"].get("close_at")}
        out["steps"].append({"id": s, "t": round(time.time() - t0, 1), "result": r})
        time.sleep(0.9)
    out["close_at"] = close_at
    out["auth_t"] = next(x["t"] for x in out["steps"] if x["id"] == "plan")
    while True:
        k = call("/health")["run"].get("keeper")
        if k and k["at"] >= close_at:
            out["keeper"] = {"t": round(time.time() - t0, 1), "result": k}
            break
        time.sleep(1)
    json.dump(out, open("web/public/fork-run.json", "w"), indent=1)
    print("steps", [(s["id"], s["result"]["ok"]) for s in out["steps"]], "keeper", out["keeper"]["result"]["ok"], out["keeper"]["result"]["position"])


main()
