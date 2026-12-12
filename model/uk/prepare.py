"""Extract complete prompts and dictated sentences from Crown copyright tests."""
import hashlib, json, random, re, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".corpus/global"
CACHE.mkdir(parents=True, exist_ok=True)
sys.path.insert(0, str(HERE.parent / "english"))
from training_data import inputs, segments, corruption

vocab, forms = inputs()
sources = json.loads((HERE/'sources.json').read_text())
seen = set()
def key(s):
    return re.sub('[^a-z0-9]', '', s.lower())

for path in [*HERE.parent.glob('.corpus/**/cases-*.jsonl'), HERE.parent/'english/handwritten.jsonl']:
    for line in path.open():
        seen.add(key(json.loads(line)[2]))
for line in (HERE.parent/'.corpus/expanded/english/confidence.jsonl').open():
    seen.add(key(json.loads(line)[1]))

def sentences(source):
    cache = CACHE / (str(source['year'])+'-'+source['sha256'][:10]+'.txt')
    if not cache.exists():
        data = subprocess.check_output(['curl','-fsSL',source['url']])
        assert hashlib.sha256(data).hexdigest() == source['sha256']
        cache.write_bytes(subprocess.check_output(['pdftotext','-layout','-','-'],input=data))
    text = cache.read_text()
    assert 'Open Government Licence' in text
    if 'spelling' in source['url'].lower():
        for m in re.finditer(r'Spelling \d+:\s+The word is [^\n]+\n(.*?)\n *The word is ',text,re.S):
            s = ' '.join(m[1].split())
            if len(s)<160 and s.endswith(('.','!','?')):
                yield s
    else:
        for page in text.rstrip().split('\f')[3:-1]:
            for line in page.splitlines():
                s = re.sub(r'^\s*\d+\s{2,}', '', line).strip()
                if re.search(r'\s{3}|[_©]|[.] [A-Z]|\b(?:page|marks?|tick|blank|barcode)\b',s,re.I):
                    continue
                if not re.fullmatch(r"[A-Z][A-Za-z0-9, ’'£%\-]+[.?]",s) or len(s.split())<5:
                    continue
                if 'gps' in source['url'].lower() and not re.match(r'Which |What |How |Why |Write |Circle |Underline |Insert |Draw |Rewrite ',s):
                    continue
                yield s

counts = {}
for split in ('test','train'):
    rng = random.Random(74132)
    with (CACHE/(split+'.jsonl')).open('w') as out:
        for src in sources:
            if (src['year']==2026) != (split=='test'):
                continue
            name = src['url'].split('/')[-1]
            counts[name] = [0,0]
            for s in sentences(src):
                if key(s) in seen:
                    continue
                seen.add(key(s))
                tokens = segments(s)
                if not any(t[1] in forms for chunk in tokens for t in chunk):
                    continue
                counts[name][0]+=1
                variants = set()
                for i in range(1 if split=='test' else 20):
                    _,_,raw,wrong,start = corruption(tokens,vocab,forms,'verb',rng)
                    error = s[:start]+wrong+s[start+len(raw):]
                    if error not in variants:
                        variants.add(error)
                        counts[name][1]+=1
                        out.write(json.dumps(['verb',error,s,name])+'\n')
    print(split,hashlib.sha256((CACHE/(split+'.jsonl')).read_bytes()).hexdigest())
(HERE/'counts.json').write_text(json.dumps(counts,indent=2)+'\n')

# Supplement Wikipedia with conversational, public-service and literary English.
from training_data import corpus
rng = random.Random(4617)
with (CACHE/'other.jsonl').open('w') as out:
    for part, limit in [('english',25000), ('taiwan/en',10000), ('exams/en',15000)]:
        n = 0
        for split, article, s in corpus(HERE.parent/'.corpus'/part):
            if split!='train' or key(s) in seen:
                continue
            tokens = segments(s)
            if not any(t[1] in forms for chunk in tokens for t in chunk):
                continue
            _,_,raw,wrong,start = corruption(tokens,vocab,forms,'verb',rng)
            error = s[:start]+wrong+s[start+len(raw):]
            out.write(json.dumps(['verb',error,s,article])+'\n')
            seen.add(key(s))
            n+=1
            if n>=limit:
                break
        print(part,n)
