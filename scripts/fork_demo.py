"""Local bridge for the page's "run it on a copy of mainnet" panel.

Runs the forklab driver against a Surfpool mainnet fork with throwaway
play-money wallets created here. Binds to 127.0.0.1 only; nothing touches
mainnet. Env: FORKLAB_DIR (wallets, exchange.json, patch_caps.py),
PLAN_PROGRAM, FORK_RPC.
"""
import json, os, subprocess, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
LAB = os.environ.get("FORKLAB_DIR", os.path.expanduser("~/forklab"))
BIN = os.path.join(HERE, "..", "forklab", "target", "release", "forklab")
RPC = os.environ.get("FORK_RPC", "http://127.0.0.1:8999")
SYMBOL, LOTS, LEAD_SECS = "AVGO", "9", 45
USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
run = {}


def rpc(method, params):
    req = urllib.request.Request(RPC, json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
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
    patch = subprocess.run(["python3", os.path.join(LAB, "patch_caps.py"), trader, run["pubkey"], "0x3e"],
                           capture_output=True, text=True)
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
        threading.Thread(target=keeper, args=(run["pubkey"], close_at), daemon=True).start()
    return ok, lines + [f"scheduled close {LEAD_SECS} seconds from now on the fork's clock"]


def keeper(owner, close_at):
    """The bot: a wallet with no rights of its own that waits for the close time and sends the close."""
    time.sleep(max(0, close_at + 2 - time.time()))
    if run.get("pubkey") != owner or run.get("close_at") != close_at:
        return
    ok, lines = stranger_act()
    tries = 1
    # The chain's clock can trail the wall clock; an early call is refused (0x6d), so try again.
    while not ok and tries < 30 and any("0x6d" in l for l in lines):
        time.sleep(2)
        ok, lines = stranger_act()
        tries += 1
    pos = lab(run["wallet"], "pos", SYMBOL)[1][-1:] if ok else []
    run["keeper"] = {"ok": ok, "lines": lines, "position": "".join(pos), "at": int(time.time()), "tries": tries}


def stranger_act():
    ok, lines = lab(os.path.join(LAB, "stranger.json"), "act", SYMBOL, owner=run["pubkey"])
    return ok, lines


STEPS = {
    "wallet": new_wallet,
    "register": register,
    "deposit": lambda: lab(run["wallet"], "deposit", "1000"),
    "open": lambda: lab(run["wallet"], "open", SYMBOL, LOTS, "buy"),
    "plan": plan,
    "act": stranger_act,
    "position": lambda: lab(run["wallet"], "pos", SYMBOL),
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
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", "8787"))), Handler).serve_forever()
