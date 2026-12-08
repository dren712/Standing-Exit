"""Local bridge for the page's "run it on a copy of mainnet" panel.

Runs the forklab driver against a Surfpool mainnet fork with throwaway
play-money wallets created here. Binds to 127.0.0.1 only; nothing touches
mainnet. Bring it up from a clean machine with scripts/fork_up.sh.
Env: FORKLAB_DIR (play wallets, exchange.json),
PLAN_PROGRAM, FORK_RPC, MAINNET_RPC (read-only: Phoenix and World accounts are
copied from it into the fork).
"""
import base64, json, os, struct, subprocess, threading, time, urllib.request

import keeper
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.environ.get("FORKLAB_DIR", os.path.expanduser("~/forklab"))
BIN = os.path.join(HERE, "..", "forklab", "target", "release", "forklab")
RPC = os.environ.get("FORK_RPC", "http://127.0.0.1:8999")
SYMBOL, LOTS, LEAD_SECS = "AVGO", "9", 45
USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
run = {}
news = {}
MAINNET = os.environ.get("MAINNET_RPC", "https://api.mainnet-beta.solana.com")
WORLD_PROGRAM = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM"
WORLD_AUTHORITY = "DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg"
# World's Chainlink feed for SOL/USD, as stored in its Up/Down market metadata.
SOL_FEED = bytes.fromhex("00028f809156a08fbb1baa92e4e7ee9f056dd262e86df0fa1e74637be7725676")
NEWS_SYMBOL, NEWS_LOTS = "SOL", "300"


def rpc(method, params, url=None):
    req = urllib.request.Request(url or RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
                                 {"content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=20))


def lab(keypair, *args, owner=None):
    env = dict(os.environ, KEYPAIR=keypair, EXCHANGE_JSON=os.path.join(LAB, "exchange.json"), FORK_RPC=RPC)
    if owner:
        env["OWNER"] = owner
    p = subprocess.run([BIN, *args], env=env, capture_output=True, text=True, timeout=120)
    lines = (p.stdout + p.stderr).strip().splitlines()
    return p.returncode == 0, lines


def new_wallet():
    path = os.path.join(LAB, "runs", f"trader-{int(time.time())}.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    subprocess.run(["solana-keygen", "new", "--no-bip39-passphrase", "-s", "-o", path], check=True, capture_output=True)
    pub = subprocess.check_output(["solana-keygen", "pubkey", path], text=True).strip()
    rpc("requestAirdrop", [pub, 5_000_000_000])
    usdc = rpc("surfnet_setTokenAccount", [pub, USDC, {"amount": 2_000_000_000}, TOKEN_PROGRAM])
    run.clear()
    run.update(wallet=path, pubkey=pub)
    return "error" not in usdc, [f"play-money wallet {pub}", "funded with 5 SOL and 2,000 USDC that exist only on this copy"]


def register():
    ok, lines = lab(run["wallet"], "register")
    trader = lines[0].split()[-1] if lines else ""
    run["trader"] = trader
    if not ok:
        return ok, lines
    patch = subprocess.run(["python3", os.path.join(HERE, "patch_caps.py"), trader, run["pubkey"], "0x3e"],
                           capture_output=True, text=True, env=dict(os.environ, FORK_RPC=RPC))
    return patch.returncode == 0, lines + ["fork only: Phoenix trading permission switched on by hand (Phoenix approves real traders itself)"]


def chain_now():
    """The fork's own clock. It stops while this machine sleeps, so it can trail the wall clock."""
    return rpc("getBlockTime", [rpc("getSlot", [])["result"]])["result"]


def plan():
    close_at = int(time.time()) + LEAD_SECS
    run["close_at"] = close_at
    run.pop("keeper", None)
    ok, lines = lab(run["wallet"], "plan", SYMBOL, "60", "0", "0", str(chain_now() + LEAD_SECS))
    if ok:
        threading.Thread(target=await_keeper, args=(run["pubkey"], close_at), daemon=True).start()
    return ok, lines + [f"scheduled close {LEAD_SECS} seconds from now on the fork's clock"]


def await_keeper(owner, close_at):
    """Waits for the keeper service (keeper.py) to close this trader's plan, and reports what it did."""
    while time.time() < close_at + keeper.RETRY_SECS + 30:
        if run.get("pubkey") != owner or run.get("close_at") != close_at:
            return
        e = keeper.result(owner, close_at - LEAD_SECS)
        if e:
            pos = lab(run["wallet"], "pos", SYMBOL)[1][-1:] if e["ok"] else []
            lines = [f"act: ok {e['sig']}", "status=3"] if e["ok"] else [e["text"]]
            run["keeper"] = {"ok": e["ok"], "lines": lines, "position": "".join(pos), "at": e["at"], "tries": 1}
            return
        time.sleep(1)
    run["keeper"] = {"ok": False, "lines": ["the keeper did not close the plan in time"], "position": "", "at": int(time.time()), "tries": 0}


def stranger_act():
    ok, lines = lab(os.path.join(LAB, "stranger.json"), "act", SYMBOL, owner=run["pubkey"])
    return ok, lines


def world_market(data):
    """Decodes the fields of a World Up/Down market the program reads, at World's documented offsets."""
    md = data[224:320]
    return {
        "settled": struct.unpack_from("<Q", data, 176)[0] != 0,
        "yes_bps": struct.unpack_from("<H", data, 184)[0],
        "opens_ms": struct.unpack_from("<q", md, 34)[0],
        "closes_ms": struct.unpack_from("<q", md, 42)[0],
        "open_price": struct.unpack_from("<Q", md, 51)[0] / 1e11 if md[50] else None,
    }


def next_sol_window():
    """The World 'SOL Up or Down' 5-minute market that closes soonest, at least 2 minutes from now."""
    filters = [{"memcmp": {"offset": 8, "bytes": WORLD_AUTHORITY}},
               {"memcmp": {"offset": 224, "bytes": keeper.b58(b"\x01\x00" + SOL_FEED)}}]
    found = rpc("getProgramAccounts", [WORLD_PROGRAM, {"encoding": "base64", "filters": filters}], MAINNET)["result"]
    now_ms = time.time() * 1000
    best = None
    for a in found:
        m = world_market(base64.b64decode(a["account"]["data"][0]))
        if m["settled"] or m["closes_ms"] - m["opens_ms"] != 300_000 or m["closes_ms"] < now_ms + 120_000:
            continue
        if not best or m["closes_ms"] < best[1]["closes_ms"]:
            best = (a["pubkey"], m)
    return best


def copy_from_mainnet(key):
    """Writes the account exactly as it is on mainnet right now into the fork."""
    v = rpc("getAccountInfo", [key, {"encoding": "base64"}], MAINNET)["result"]["value"]
    data = base64.b64decode(v["data"][0])
    rpc("surfnet_setAccount", [key, {"lamports": v["lamports"], "data": data.hex(), "owner": v["owner"], "executable": False}])
    return world_market(data)


def news_log(text, ok=True):
    news.setdefault("events", []).append({"at": int(time.time()), "ok": ok, "text": text})


def news_trader(name, side, want, market):
    path = os.path.join(LAB, "runs", f"news-{name}-{int(time.time())}.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    subprocess.run(["solana-keygen", "new", "--no-bip39-passphrase", "-s", "-o", path], check=True, capture_output=True)
    pub = subprocess.check_output(["solana-keygen", "pubkey", path], text=True).strip()
    rpc("requestAirdrop", [pub, 5_000_000_000])
    rpc("surfnet_setTokenAccount", [pub, USDC, {"amount": 2_000_000_000}, TOKEN_PROGRAM])
    ok, lines = lab(path, "register")
    trader = lines[0].split()[-1] if lines else ""
    subprocess.run(["python3", os.path.join(HERE, "patch_caps.py"), trader, pub, "0x3e"], capture_output=True,
                   env=dict(os.environ, FORK_RPC=RPC))
    for args in (["deposit", "1000"], ["open", NEWS_SYMBOL, NEWS_LOTS, side], ["newsplan", NEWS_SYMBOL, market, want]):
        ok, lines = lab(path, *args)
        if not ok:
            raise RuntimeError(f"{name}: {args[0]} failed: {lines[-1:]}")
    t = {"name": name, "side": side, "want": want, "wallet": path, "pubkey": pub, "position": pos_line(path)}
    news["traders"].append(t)
    return t


def pos_line(path):
    return "".join(lab(path, "pos", NEWS_SYMBOL)[1][-1:])


def news_attempt(t):
    return lab(os.path.join(LAB, "stranger.json"), "news", NEWS_SYMBOL, news["market"], owner=t["pubkey"])


def news_run():
    try:
        news_log("Looking up World's next 'SOL Up or Down' 5-minute market on mainnet")
        found = next_sol_window()
        if not found:
            raise RuntimeError("no open World SOL 5-minute market found")
        key, m = found
        news.update(market=key, opens_ms=m["opens_ms"], closes_ms=m["closes_ms"])
        copy_from_mainnet(key)
        news_log(f"World market {key[:6]}... copied from mainnet into the local copy: not settled yet")
        news_trader("long", "buy", "no", key)
        news_log("Trader A: long SOL, News exit set to close if the window settles NO (SOL down)")
        news_trader("short", "sell", "yes", key)
        news_log("Trader B: short SOL, News exit set to close if the window settles YES (SOL up)")
        for t in news["traders"]:
            ok, lines = news_attempt(t)
            refused = not ok and any("0x6d" in l for l in lines)
            news_log(f"Stranger tries Trader {'A' if t['name'] == 'long' else 'B'}'s News exit early: "
                     + ("refused on-chain, the market has not settled" if refused else f"unexpected: {lines[-1:]}"), refused)
        news["stage"] = "waiting"
        deadline = m["closes_ms"] / 1000 + 900
        while time.time() < deadline:
            time.sleep(5)
            v = rpc("getAccountInfo", [key, {"encoding": "base64"}], MAINNET)["result"]["value"]
            if world_market(base64.b64decode(v["data"][0]))["settled"]:
                break
        else:
            raise RuntimeError("World market did not settle within 15 minutes of its close")
        m = copy_from_mainnet(key)
        news["yes_bps"] = m["yes_bps"]
        result = {10_000: "YES (SOL up)", 0: "NO (SOL down)"}.get(m["yes_bps"], f"split, {m['yes_bps'] / 100:.0f}% YES")
        news_log(f"World settled the market on mainnet: {result}. Settled account copied into the local copy")
        news["stage"] = "keeper"
        since = int(time.time()) - 5
        for t in news["traders"]:
            who = "Trader A (long)" if t["name"] == "long" else "Trader B (short)"
            e = None
            while not e and time.time() < since + 180:
                time.sleep(1)
                e = keeper.result(t["pubkey"], since)
            t["closed"] = bool(e and e["ok"] and e["text"].startswith("closed"))
            t["position_after"] = pos_line(t["wallet"])
            if t["closed"]:
                news_log(f"Keeper bot: {who} closed by the News exit, tx {e['sig'][:12]}... · {t['position_after']}")
            elif e and e["ok"]:
                news_log(f"Keeper bot: {who} refused on-chain, not the result they chose; position stays open · {t['position_after']}")
            else:
                news_log(f"Keeper bot: {who} unexpected: {e['text'] if e else 'no result from the keeper'}", False)
        news["stage"] = "done"
    except Exception as e:
        news_log(str(e), False)
        news["stage"] = "failed"


def news_start():
    if news.get("stage") in ("setup", "waiting", "keeper"):
        return False, ["a News exit run is already in progress"]
    news.clear()
    news.update(stage="setup", traders=[], started=int(time.time()))
    threading.Thread(target=news_run, daemon=True).start()
    return True, ["started"]


STEPS = {
    "wallet": new_wallet,
    "register": register,
    "deposit": lambda: lab(run["wallet"], "deposit", "1000"),
    "open": lambda: lab(run["wallet"], "open", SYMBOL, LOTS, "buy"),
    "plan": plan,
    "act": stranger_act,
    "position": lambda: lab(run["wallet"], "pos", SYMBOL),
    "news": news_start,
}


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("access-control-allow-origin", "*")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/health":
            slot = rpc("getSlot", []).get("result")
            return self.reply(200, {"ok": True, "slot": slot, "symbol": SYMBOL, "run": run})
        if self.path == "/keeper":
            return self.reply(200, {"ok": True, "keeper": keeper.summary()})
        if self.path == "/news":
            public = {k: v for k, v in news.items() if k != "traders"}
            public["traders"] = [{k: t.get(k) for k in ("name", "side", "want", "pubkey", "position", "closed", "position_after")}
                                 for t in news.get("traders", [])]
            return self.reply(200, {"ok": True, "news": public})
        self.reply(404, {"ok": False})

    def do_POST(self):
        step = STEPS.get(self.path.removeprefix("/step/"))
        if not step:
            return self.reply(404, {"ok": False, "lines": ["unknown step"]})
        try:
            ok, lines = step()
        except Exception as e:
            ok, lines = False, [str(e)]
        self.reply(200, {"ok": ok, "lines": lines, "run": run})


if __name__ == "__main__":
    keeper.start()
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", "8787"))), Handler).serve_forever()
