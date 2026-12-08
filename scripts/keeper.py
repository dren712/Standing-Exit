"""Keeper: watches every Standing Exit plan on chain and sends the close when one is due.

The plan accounts are the only state; nothing is stored here. It signs with a
wallet that has no rights over any position: the program decides whether a close
is allowed, so a refused call costs a fee and changes nothing.

  - Scheduled close: sends the close once the chain's clock passes the close time.
  - News exit: once the plan's World market has settled, sends the News exit and
    the close. The program reads the result; if it is not the one the trader
    chose, the call is refused and the position stays open. A News plan may also
    carry a close time as a deadline; past it the plain close is sent.
  - A plan already triggered by a rule, or partly closed: sends the close again.
A send that fails for any reason other than a lasting refusal (RPC error, stale
price, Phoenix error, partial fill) is retried with a growing pause. State about
tries lives in memory; after a restart the keeper rediscovers every plan from
chain and starts counting again, which is safe because the program decides.
Plans on the time and level rules need price readings recorded each period; this
keeper does not send those yet.

Env: FORK_RPC, PLAN_PROGRAM, FORKLAB_DIR (exchange.json, keeper wallet).
Run alone with `python3 scripts/keeper.py`, or inside the fork bridge.
"""
import base64, json, os, struct, subprocess, threading, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.environ.get("FORKLAB_DIR", os.path.expanduser("~/forklab"))
BIN = os.path.join(HERE, "..", "forklab", "target", "release", "forklab")
RPC = os.environ.get("FORK_RPC", "http://127.0.0.1:8999")
# Same default as forklab and the program's declare_id; the fork bring-up sets PLAN_PROGRAM.
PROGRAM = os.environ.get("PLAN_PROGRAM", "2EDYFWLbhBtqVmE3F9qaMUh44fw1La9HeCCkbftRZ5vQ")
WORLD_PROGRAM = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM"
WALLET = os.path.join(LAB, "keeper.json")
PLAN_LEN, ACTIVE, TRIGGERED, CLOSED = 232, 1, 2, 3
TICK_SECS = 3
# A plan refused as early (the chain clock trails the wall clock) is retried for this long.
RETRY_SECS = 120
# Any other failure (RPC error, stale fork price, Phoenix error, partial fill) is retried
# with a growing pause, up to MAX_TRIES sends; the program refuses anything not allowed,
# so a retry can only cost a fee.
MAX_TRIES, MAX_BACKOFF_SECS = 12, 60
# Refusals that will not change by trying again (see program/src/error.rs).
PERMANENT = {"0x64": "not Phoenix", "0x65": "wrong market", "0x67": "not owner", "0x68": "no position",
             "0x69": "bad settings", "0x6f": "not a World market"}
NOT_ACTIVE, RULE_NOT_MET = "0x6a", "0x6d"

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

state = {"started": 0, "wallet": "", "program": PROGRAM, "scans": 0, "last_scan": 0, "error": "",
         "plans": [], "events": []}
_done = {}  # plan -> "closed" | "left_open" | "gave_up"
_tries = {}  # plan -> {"first": wall time of the first send, "n": sends so far, "next": earliest next send}
_lock = threading.Lock()


def b58(raw):
    n, out = int.from_bytes(raw, "big"), ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    return "1" * (len(raw) - len(raw.lstrip(b"\0"))) + out


def rpc(method, params):
    req = urllib.request.Request(RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                 {"content-type": "application/json"})
    body = json.load(urllib.request.urlopen(req, timeout=20))
    if "error" in body:
        raise RuntimeError(f"{method}: {body['error']}")
    return body["result"]


def lab(*args, owner):
    env = dict(os.environ, KEYPAIR=WALLET, EXCHANGE_JSON=os.path.join(LAB, "exchange.json"), FORK_RPC=RPC,
               PLAN_PROGRAM=PROGRAM, OWNER=owner)
    p = subprocess.run([BIN, *args], env=env, capture_output=True, text=True, timeout=120)
    return p.returncode == 0, (p.stdout + p.stderr).strip().splitlines()


def symbols():
    with open(os.path.join(LAB, "exchange.json")) as f:
        return {m["marketPubkey"]: m["symbol"] for m in json.load(f)["markets"]}


def decode(key, data):
    q = lambda o: struct.unpack_from("<q", data, o)[0]
    return {"plan": key, "owner": b58(data[0:32]), "orderbook": b58(data[64:96]), "status": data[168],
            "long": data[169] == 1, "reason": data[171], "news_on": data[174], "closed_ts": q(176),
            "close_at": q(192), "news_market": b58(data[200:232]) if data[174] else ""}


def chain_now():
    return rpc("getBlockTime", [rpc("getSlot", [])])


def world_settled(market):
    v = rpc("getAccountInfo", [market, {"encoding": "base64"}])["value"]
    if not v or v["owner"] != WORLD_PROGRAM:
        return False
    data = base64.b64decode(v["data"][0])
    return len(data) >= 320 and struct.unpack_from("<Q", data, 176)[0] != 0


def log(plan, text, ok=True, sig="", final=True):
    state["events"] = ([{"at": int(time.time()), "plan": plan["plan"], "owner": plan["owner"], "symbol": plan["symbol"],
                         "text": text, "ok": ok, "sig": sig, "final": final}] + state["events"])[:40]


def signature(lines):
    return next((l.split()[-1] for l in lines if ": ok " in l), "")


def kind(p):
    return "news" if p["news_on"] else "time" if p["close_at"] else "rule"


def due(p, now):
    if p["status"] == TRIGGERED:
        return True
    if p["status"] != ACTIVE:
        return False
    if 0 < p["close_at"] <= now:
        return True  # a scheduled close, or a News plan's own deadline
    return bool(p["news_on"]) and world_settled(p["news_market"])


def outcome(ok, lines, news_pending):
    """What one close attempt did, from forklab's output."""
    text = "\n".join(lines)
    if ok:
        return "closed" if "status=3" in text else "partial"
    if NOT_ACTIVE in text:
        return "already_closed"
    if RULE_NOT_MET in text:
        return "left_open" if news_pending else "early"
    if any(code in text for code in PERMANENT):
        return "refused"
    return "retry"


def handle(p, now, clock=time.time):
    t = _tries.setdefault(p["plan"], {"first": clock(), "n": 0, "next": 0})
    if clock() < t["next"]:
        return
    t["n"] += 1
    # Past a News plan's deadline the plain close is sent: the program closes on the
    # deadline whatever World did, even if World's market account is gone.
    news_pending = bool(p["news_on"]) and p["status"] == ACTIVE and not 0 < p["close_at"] <= now
    if news_pending:
        ok, lines = lab("news", p["symbol"], p["news_market"], owner=p["owner"])
    else:
        ok, lines = lab("act", p["symbol"], owner=p["owner"])
    what = outcome(ok, lines, news_pending)
    last = (lines or ["no output"])[-1][:160]
    if what == "closed":
        _done[p["plan"]] = "closed"
        why = "World settled on the chosen result" if news_pending else "close time reached"
        log(p, f"closed {p['symbol']} ({why})", True, signature(lines))
    elif what == "already_closed":
        _done[p["plan"]] = "closed"
        log(p, f"{p['symbol']} already closed by another caller", True)
    elif what == "left_open" and p["close_at"] > 0:
        # World went the other way, but the plan's own deadline still closes it.
        _tries[p["plan"]] = {"first": p["close_at"], "n": 0, "next": p["close_at"]}
        log(p, f"{p['symbol']} World settled the other way; waiting for the plan's deadline", True, final=False)
    elif what == "left_open":
        _done[p["plan"]] = "left_open"
        log(p, f"{p['symbol']} left open: World settled on the other result or a split, refused on-chain", True)
    elif what == "early" and clock() - t["first"] < RETRY_SECS:
        t["next"] = clock() + TICK_SECS  # the chain's clock trails the wall clock; try again next tick
    elif what in ("partial", "retry") and t["n"] < MAX_TRIES:
        t["next"] = clock() + min(MAX_BACKOFF_SECS, TICK_SECS * 2 ** t["n"])
        note = "partly closed, the rest is retried" if what == "partial" else f"close failed, retrying: {last}"
        log(p, f"{p['symbol']} {note}", what == "partial", signature(lines), final=False)
    else:
        _done[p["plan"]] = "gave_up"
        log(p, f"{p['symbol']} close failed after {t['n']} tries: {PERMANENT.get(next((c for c in PERMANENT if c in last), ''), last)}", False)


def scan(markets):
    accounts = rpc("getProgramAccounts", [PROGRAM, {"encoding": "base64", "filters": [{"dataSize": PLAN_LEN}]}])
    now = chain_now()
    plans = []
    for a in accounts:
        p = decode(a["pubkey"], base64.b64decode(a["account"]["data"][0]))
        p["symbol"] = markets.get(p["orderbook"], "?")
        p["kind"] = kind(p)
        if p["plan"] not in _done and p["symbol"] != "?" and due(p, now):
            handle(p, now)
        p["keeper"] = _done.get(p["plan"], "watching" if p["status"] == ACTIVE else "")
        plans.append(p)
    with _lock:
        state.update(plans=plans, scans=state["scans"] + 1, last_scan=int(time.time()), chain_time=now, error="")


def wallet():
    if not os.path.exists(WALLET):
        subprocess.run(["solana-keygen", "new", "--no-bip39-passphrase", "-s", "-o", WALLET], check=True, capture_output=True)
    pub = subprocess.check_output(["solana-keygen", "pubkey", WALLET], text=True).strip()
    if rpc("getBalance", [pub])["value"] < 1_000_000_000:
        rpc("requestAirdrop", [pub, 5_000_000_000])  # fork SOL for fees only
    return pub


def result(owner, since):
    """The keeper's final outcome for a trader's plan after `since`, or None while it is still working on it."""
    for e in state["events"]:
        if e["owner"] == owner and e["at"] >= since and e.get("final", True):
            return e
    return None


def summary():
    with _lock:
        plans = state["plans"]
        active = [p for p in plans if p["status"] == ACTIVE]
        upcoming = sorted(p["close_at"] for p in active if p["kind"] == "time" and p["close_at"])
        return {"running": bool(state["started"]), "started": state["started"], "wallet": state["wallet"],
                "program": PROGRAM, "scans": state["scans"], "last_scan": state["last_scan"],
                "chain_time": state.get("chain_time", 0), "error": state["error"],
                "plans": len(plans), "watching": sum(1 for p in active if p["plan"] not in _done),
                "watching_news": sum(1 for p in active if p["kind"] == "news" and p["plan"] not in _done),
                "next_close_at": upcoming[0] if upcoming else 0,
                "closed": sum(1 for p in plans if p["status"] == CLOSED),
                "events": state["events"][:12]}


def run_forever():
    state["started"] = int(time.time())
    state["wallet"] = wallet()
    markets = symbols()
    while True:
        try:
            scan(markets)
        except Exception as e:
            state["error"] = str(e)[:200]
        time.sleep(TICK_SECS)


def start():
    threading.Thread(target=run_forever, daemon=True).start()


if __name__ == "__main__":
    start()
    while True:
        time.sleep(30)
        s = summary()
        print(f"{time.strftime('%H:%M:%S')} watching {s['watching']} of {s['plans']} plans · closed {s['closed']} · "
              f"{s['events'][0]['text'] if s['events'] else 'no closes yet'} {s['error']}", flush=True)
