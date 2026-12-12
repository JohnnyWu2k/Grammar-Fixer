"""Collect public civil judgments only, caching compressed responses by case ID."""
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import html
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import urlencode, unquote

HERE = Path(__file__).resolve().parent
WORK = HERE.parent / '.corpus/civil'
WORK.mkdir(parents=True,exist_ok=True)
ROOT = 'https://judgment.judicial.gov.tw/FJUD/'
def get(url):
    if not url.startswith(ROOT):
        raise ValueError(url)
    time.sleep(0.3)
    p=subprocess.run(['curl','-fsS','--max-filesize','3500000','--max-time','25',url],capture_output=True)
    return p.stdout if not p.returncode else b''

def search(args):
    code,kind,year=args
    query=ROOT+'qryresult.aspx?'+urlencode(dict(jud_court=code,jud_sys='V',jud_year=year,jud_case=kind,jud_no=''))+'&judtype'
    frame=re.search('iframe src="(qryresultlst.aspx[^"]+)"',get(query).decode(errors='ignore'))
    if not frame:
        return {}
    listing=get(ROOT+html.unescape(frame[1])).decode(errors='ignore')
    results={}
    for href, label in re.findall(r'href="(data.aspx\?ty=JD[^"]+)">([^<]*判決)</a>',listing):
        url=ROOT+html.unescape(href)
        jid=unquote(url.split('id=')[1].split('&')[0])
        if not jid.startswith(code+'V,'+str(year)+','+kind+','):
            continue
        key=hashlib.sha256(jid.encode()).hexdigest()[:20]
        results[key]=dict(url=url,jid=jid,court=code,kind=kind,year=year)
    return results

def save(row):
    key,item=row
    target=WORK/(key+'.gz')
    data=gzip.decompress(target.read_bytes()) if target.exists() else get(item['url'])
    if b'jud_content' not in data:
        return None
    digest=hashlib.sha256(data).hexdigest()
    if item.get('sha256',digest)!=digest:
        raise ValueError(key)
    if not target.exists():
        target.write_bytes(gzip.compress(data,compresslevel=3,mtime=0))
    return key,dict(item,sha256=digest)

with ThreadPoolExecutor(max_workers=3) as pool:
    manifest=HERE/'sources.json'
    if manifest.exists():
        cases=json.loads(manifest.read_text())
    else:
        cases={}
        queries=[(code,kind,year) for year in (114,112,109,105,100)
                 for code,kind in [('TPS','台上'),('TPH','上'),('TPH','勞上'),('TCH','上易'),
                                   ('KSH','上'),('TPD','訴'),('PCD','訴'),('TCD','訴'),
                                   ('TND','訴'),('KSD','訴'),('HLD','訴'),('IPC','民著訴')]]
        for result in pool.map(search,queries):
            cases.update(result)
        (WORK/'cases.json').write_text(json.dumps(cases,ensure_ascii=False))
    print('listed',len(cases),flush=True)
    valid={}
    for row in pool.map(save,cases.items()):
        if row:
            valid[row[0]]=row[1]
            if len(valid)%50==0:
                print('received',len(valid),flush=True)
    if manifest.exists() and len(valid)!=len(cases):
        raise ValueError("Missing archived decisions")
    if valid:
        manifest.write_text(json.dumps(valid,indent=2,ensure_ascii=False)+'\n')
    print('verified',len(valid))
