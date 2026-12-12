"""Fit on Wikipedia and UK exam prompts. Set the threshold only on development data."""
import json, subprocess, os
from pathlib import Path
os.environ['OMP_NUM_THREADS']='2'
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier

here = Path(__file__).parent
data = np.frombuffer(subprocess.check_output(['bun','model/uk/features.ts']),dtype='<f4').reshape(-1,69)
assert np.isfinite(data).all()
src, clean, y = data[:,:3].T
x = data[:,3:]
train = src < 3
dev = src == 3
assert (src==1).sum()>0 and dev.any()
model = HistGradientBoostingClassifier(max_iter=120, learning_rate=.09, max_leaf_nodes=23,
    min_samples_leaf=45, l2_regularization=2, early_stopping=False, random_state=204)
model.fit(x[train],y[train],sample_weight=np.where(src[train]==1,3.,1.))
scores = model.decision_function(x[dev])
metrics = []
for i in range(-40,41):
    selected = scores>=i/20
    hits = int(y[dev][selected].sum())
    flags = int(clean[dev][selected].sum())
    wrong = int(selected.sum()) - hits - flags
    metrics.append(dict(threshold=i/20,hits=hits,flags=flags,wrong=wrong))
# Cap suggestions on 10,000 untouched sentences. Count before rule overlap.
choice = max((m for m in metrics if m['flags']<=450),key=lambda m:m['hits']-.25*m['wrong'])
trees = []
for tree, in model._predictors:
    trees.append([[float(n['value'])] if n['is_leaf'] else
        [int(n['feature_idx']),float(n['num_threshold']),int(n['left']),int(n['right'])] for n in tree.nodes])
result = dict(bias=model._baseline_prediction.item(),threshold=choice['threshold'],trees=trees)
report = dict(rows=int(train.sum()),positive=int(y[train].sum()),examRows=int((src==1).sum()),examHits=int(y[src==1].sum()),choice=choice,dev=metrics)
(here/'selection.json').write_text(json.dumps(report,indent=2)+'\n')
Path('src/data/english-verb-trees.json').write_text(json.dumps(result,separators=(',',':'))+'\n')
print({k:v for k,v in report.items() if k!='dev'})
