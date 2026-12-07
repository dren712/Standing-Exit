RISE ?= ../rise-public

.PHONY: verify program rules web

# Runs every check and writes web/public/proof.json. Spends nothing and touches no network but crates.io.
verify: rules program web

rules:
	cargo test --manifest-path rules/Cargo.toml

program:
	cd program && cargo build-sbf --tools-version v1.52
	cd program && PHOENIX_MAINNET_BPF_PROGRAMS=1 cargo test --test plan -- --nocapture --test-threads=1 2>&1 | tee target/verify.log | grep -E "^test |^refused|CU=" ; \
	python3 ../scripts/proof.py < target/verify.log

web:
	cd web && pnpm install --frozen-lockfile && pnpm test && pnpm build

# Local fork demo (play money only; needs surfpool on 8999, refresh.py, PLAN_PROGRAM)
fork-demo:
	PLAN_PROGRAM=$${PLAN_PROGRAM} python3 scripts/fork_demo.py
