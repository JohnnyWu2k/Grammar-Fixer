"""Maximize minimum recall across independent development sets at fixed review budgets."""
from pathlib import Path
import json
import sys
here=Path(__file__).resolve().parent
if "--civil" in sys.argv:
    here=here.parent / "civil"
work=here.parent / ".corpus" / here.name
sets=[json.loads((work/f"{k}.json").read_text()) for k in ["dev","local"]]
eligible=[]
for pair in zip(*(d["results"] for d in sets),strict=True):
    if all(x["clean"] <= .013*d["clean"] and x["extra"] <= .02*d["errors"] for d,x in zip(sets,pair)):
        eligible.append((min(x["hits"]/d["errors"] for d,x in zip(sets,pair)),pair))
_, selected=max(eligible,key=lambda x:x[0])
path=here.parents[1]/"src/data/review-confidence.json"
model=json.loads(path.read_text())
model["threshold"]=selected[0]["threshold"]
path.write_text(json.dumps(model,separators=(",",":"))+"\n")
report=[dict(x,originals=d["clean"],errors=d["errors"]) for x,d in zip(selected,sets)]
(here/"selection.json").write_text(json.dumps(report,indent=2)+"\n")
print(report)
