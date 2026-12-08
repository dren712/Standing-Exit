#!/usr/bin/env bash
# Brings up the local mainnet copy for the bridge, from a clean machine. Play money only.
#
#   MAINNET_RPC=https://mainnet.helius-rpc.com/?api-key=... scripts/fork_up.sh
#
# 1. starts Surfpool on FORK_PORT (unless one already answers there), reading
#    accounts from MAINNET_RPC (read-only; the public RPC works but rate-limits);
# 2. fetches Phoenix's exchange description (market and account addresses);
# 3. makes throwaway fork-only keypairs: payer, stranger, keeper, and a fresh
#    plan program id (Surfpool caches programs, so each copy gets its own id);
# 4. deploys program/target/deploy/standing_exit.so to the copy;
# 5. starts scripts/refresh.py, then the bridge (scripts/fork_demo.py) on :8787.
# Keypairs live in FORKLAB_DIR (default ~/forklab), outside the repo. Nothing here
# signs for a real wallet or sends to a real cluster.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LAB="${FORKLAB_DIR:-$HOME/forklab}"
MAINNET_RPC="${MAINNET_RPC:-https://api.mainnet-beta.solana.com}"
FORK_PORT="${FORK_PORT:-8997}"
WS_PORT=$((FORK_PORT - 1))
FORK_RPC="http://127.0.0.1:$FORK_PORT"
SO="$ROOT/program/target/deploy/standing_exit.so"
export FORKLAB_DIR="$LAB" FORK_RPC MAINNET_RPC
mkdir -p "$LAB"

rpc() { curl -s -m 20 "$FORK_RPC" -H 'content-type: application/json' -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$1\",\"params\":$2}"; }

if ! rpc getSlot '[]' | grep -q result; then
  echo "starting surfpool on $FORK_PORT (log $LAB/surfpool.log)"
  SURFPOOL_DATASOURCE_RPC_URL="$MAINNET_RPC" nohup surfpool start --port "$FORK_PORT" --ws-port "$WS_PORT" \
    --no-tui --no-studio --no-deploy --ci > "$LAB/surfpool.log" 2>&1 &
  for _ in $(seq 60); do rpc getSlot '[]' | grep -q result && break; sleep 1; done
fi
rpc getSlot '[]' | grep -q result || { echo "surfpool did not start; see $LAB/surfpool.log"; exit 1; }

curl -sSf -m 30 https://perp-api.phoenix.trade/v1/view/exchange -o "$LAB/exchange.json"
for k in payer stranger keeper program; do
  [ -f "$LAB/$k.json" ] || solana-keygen new --no-bip39-passphrase -s -o "$LAB/$k.json" > /dev/null
done
for k in payer stranger keeper; do
  rpc requestAirdrop "[\"$(solana-keygen pubkey "$LAB/$k.json")\", 20000000000]" > /dev/null
done
[ -f "$SO" ] || (cd "$ROOT/program" && cargo build-sbf --tools-version v1.52)
[ -x "$ROOT/forklab/target/release/forklab" ] || (cd "$ROOT/forklab" && cargo build --release)
PLAN_PROGRAM="$(solana-keygen pubkey "$LAB/program.json")"
export PLAN_PROGRAM
if ! rpc getAccountInfo "[\"$PLAN_PROGRAM\"]" | grep -q executable; then
  RUST_LOG=error solana program deploy -u "$FORK_RPC" --ws "ws://127.0.0.1:$WS_PORT" -k "$LAB/payer.json" \
    --program-id "$LAB/program.json" "$SO"
fi
echo "plan program on the copy: $PLAN_PROGRAM"

nohup python3 "$ROOT/scripts/refresh.py" > "$LAB/refresh.log" 2>&1 &
echo "refresh.py started (log $LAB/refresh.log); bridge on http://127.0.0.1:${PORT:-8787}"
exec python3 "$ROOT/scripts/fork_demo.py"
