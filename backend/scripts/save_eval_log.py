"""Store the JSON result printed by scripts/evaluate.py (--no-db runs) into MongoDB."""
import json, pathlib, sys
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
from app.db import db, now
txt = pathlib.Path(sys.argv[1]).read_text()
res = json.loads(txt[txt.index("{"):])
res["at"] = now()
db.evaluations.insert_one(res)
print("saved", res["name"])
