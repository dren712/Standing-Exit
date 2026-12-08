"""Turn the program test output into web/public/proof.json. Fails if any test failed."""
import datetime, json, pathlib, re, sys

OUT = pathlib.Path(__file__).resolve().parent.parent / "web" / "public" / "proof.json"

log = sys.stdin.read()
# With --nocapture a test's own output sits between its name and its result.
parts = re.split(r"^test ([\w:]+) \.\.\. ", log.split("\ntest result:")[0], flags=re.M)[1:]
tests = [{"name": n, "passed": body.rstrip().endswith("ok")} for n, body in zip(parts[::2], parts[1::2])]
units = {}
for name, value in re.findall(r"(\w+) CU=(\d+)$", log, re.M):
    units[name] = max(units.get(name, 0), int(value))
proof = {
    "generated": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
    "environment": "LiteSVM with Phoenix mainnet program bytecode; local simulation, not mainnet",
    "phoenix_program": "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih",
    "tests": tests,
    "refusals": sorted(set(re.findall(r"refused: (\w+)$", log, re.M))),
    "compute_units": units,
}
OUT.write_text(json.dumps(proof, indent=2) + "\n")
print(json.dumps(proof, indent=2))
if not tests or not all(t["passed"] for t in tests):
    sys.exit("verify FAILED")
print(f"verify OK: {len(tests)} scenarios passed")
