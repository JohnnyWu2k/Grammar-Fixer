"""Train compact decision trees on the ranker's strongest local alternatives."""
import json
from pathlib import Path
import sys
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier

data = np.frombuffer(sys.stdin.buffer.read(),dtype='<f4').reshape(-1,43)
assert len(data)>30000 and np.isfinite(data).all()
x,y=data[:,1:],data[:,0]
model=HistGradientBoostingClassifier(max_iter=80,learning_rate=.09,max_leaf_nodes=15,
    min_samples_leaf=65,l2_regularization=2,early_stopping=False,random_state=204)
model.fit(x,y)
trees=[]
for estimator, in model._predictors:
    tree=[]
    for n in estimator.nodes:
        if n["is_leaf"]:
            tree.append([float(n["value"])])
        else:
            tree.append([int(n["feature_idx"]),float(n["num_threshold"]),int(n["left"]),int(n["right"])])
    trees.append(tree)
report=dict(examples=len(y),positive=int(y.sum()),bias=model._baseline_prediction.item(),threshold=0,trees=trees)
Path("src/data/review-confidence.json").write_text(json.dumps(report,separators=(",",":"))+"\n")
print(len(y), y.sum())
