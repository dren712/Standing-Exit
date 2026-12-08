RISE ?= ../rise-public

.PHONY: verify program rules keeper web fork-up fork-demo

keeper:
	cd scripts && python3 test_keeper.py

# Runs every check and writes web/public/proof.json. Spends nothing and touches no network but crates.io.
verify: rules program keeper web

rules:
	cargo test --manifest-path rules/Cargo.toml

program:
	cd program && cargo build-sbf --tools-version v1.52
	cd program/tests/attacker && cargo build-sbf --tools-version v1.52
	cd program && PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test --test plan -- --nocapture --test-threads=1 2>&1 | tee target/verify.log | grep -E "^test |^refused|CU=" ; \
	python3 ../scripts/proof.py < target/verify.log

web:
	cd web && pnpm install --frozen-lockfile && pnpm test && pnpm build

# Local mainnet copy from a clean machine: surfpool, a fresh plan program id, refresh.py,
# then the bridge on :8787. Play money only. MAINNET_RPC (e.g. Helius) is read-only.
fork-up:
	scripts/fork_up.sh

# Bridge only, against a copy that is already up (needs surfpool, refresh.py, PLAN_PROGRAM)
fork-demo:
	PLAN_PROGRAM=$${PLAN_PROGRAM} python3 scripts/fork_demo.py
