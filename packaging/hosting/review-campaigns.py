"""Run privately on the Meridian VPS. With no arguments, list recent solo campaigns."""
import argparse
import json
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--directory", type=Path, default=Path("/var/lib/meridian-rooms/campaign-reports"))
parser.add_argument("--finished", action="store_true", help="only show recorded outcomes")
parser.add_argument("--id", help="print the full timeline for a listed report ID")
args = parser.parse_args()
reports = []
for path in args.directory.glob("*.json"):
    if args.id and not path.stem.startswith(args.id):
        continue
    report = json.loads(path.read_text())
    last = report["points"][-1]
    if args.finished and last["outcome"] == "playing":
        continue
    reports.append((report["updated"], path.stem, report))
reports.sort(reverse=True)
if args.id:
    if len(reports) != 1:
        parser.exit(1, f"Matched {len(reports)} campaigns. Use a unique ID from the list.\n")
    print(json.dumps(reports[0][2], indent=2))
elif reports:
    print("Updated (UTC)         Report ID     Player    Turns seen   Outcome")
    for updated, key, report in reports[:50]:
        first, last = report["points"][0], report["points"][-1]
        turns = f"{first['turn']}-{last['turn']}"
        result = "in progress" if last["outcome"] == "playing" else (
            f"{last['winner']} · {last['outcome']}" if last["winner"] else "player eliminated")
        print(f"{updated[:19]}Z  {key[:12]}  {report['player']:<9} {turns:<12} {result}")
else:
    print("No matching campaign reports.")
