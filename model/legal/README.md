# 國家考試與憲法法庭判決校正模型

本輪接續 baf905f，加入 3,505 句中文訓練語料。中文共 2,755,352 句，中英文累計 7,925,092 句。重建中文及注音詞頻表、重訓同音字排序、用既有開發集校準建議門檻。英文權重沿用上版。未壓縮的 src/data 含模型、詞典、輔助程式共 38,770,929 bytes，低於 150,000,000 bytes 上限。

## 來源與切分

- [考試院考選部國家考試開放資料](https://data.gov.tw/dataset/170565)提供題本連結，索引採[政府資料開放授權條款第 1 版](https://data.gov.tw/license)。從 110 至 115 年各抽取 24 份不同科目的申論卷，涵蓋商事法、教育行政、公共政策、社會學、經濟學等。144 份中 1 份沒有合適句子。110 至 114 年 119 份、93 種科目名稱，共 707 句投入訓練。115 年 24 份共 136 句留作測試。
- [司法院憲法法庭](https://cons.judicial.gov.tw/judcurrentNew1.aspx?fid=38)的 111 至 114 年判決共 52 件，取得 2,798 句訓練文字。115 年 8 件共 256 句留作測試。範圍限憲法法庭，尚未涵蓋一般民刑事或行政法院判決。僅從主文與法律論述段落選句，排除事實背景、聲請人陳述、當事人稱謂和疑似識別資訊。自動規則未經逐句人工審核。
- 依[著作權法第 9 條](https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=J0070017&flno=9)選取官方考試題目與裁判公文。兩類資料皆先正規化、比對歷次中文語料指紋並去重。相同句子優先保留在測試組，仍可能有相近句型。下載網址、年份、科目或判決字號、SHA-256 和保留句數見[來源清單](sources.json)。封裝不含原卷、判決全文及逐句語料。

## 固定測試集

用上版同音字表隨機替換一字，兩版共用同一組擾動。任一建議的首選能單獨還原整句即算命中。原句標記指未擾動的句子被提出建議。結果衡量文字校正能力，無法推論答題、法律推理或案件預測能力。

| 測試 | 上版命中 | 本版命中 | 原句標記或負例誤轉 |
|---|---:|---:|---:|
| 115 年國考 | 57 / 136（41.91%） | 58 / 136（42.65%） | 0 → 0 |
| 115 年憲法法庭判決 | 80 / 256（31.25%） | 101 / 256（39.45%） | 1 → 1 |
| 115 年學測與會考中文 | 67 / 167 | 66 / 167 | 0 → 0 |
| 政府中文 | 7,430 / 17,078 | 7,408 / 17,078 | 73 → 72 |
| 多來源中文 | 4,168 / 9,890 | 4,151 / 9,890 | 34 → 34 |
| 注音鍵碼 | 858 / 1,440 | 858 / 1,440 | 0 → 0 |

本輪增益主要來自憲法法庭文字。國考僅多命中一題，原有三組中文保留集略降。判決測試僅涵蓋 8 件，同一判決內的句子相互關聯。

## 重現

使用本版程式碼與 baf905f 的 src/data 權重、[上一輪快取及依賴](../exams/README.md)，BASE 指向 60f1369 的語料工作區。先產生固定題組、跑上版，再以相同題組評測新模型。備份現有權重後在獨立工作區執行。

```sh
export GRAMMEND_LEGAL=1 OPENBLAS_NUM_THREADS=1
python model/exams/fetch.py --legal
python model/legal/exclude.py "$BASE"
python model/legal/collect.py
python model/legal/merge.py
bun model/legal/freeze.ts
for group in e j; do
  GRAMMEND_FROZEN_HAN_PAIRS=model/.corpus/legal/zh/$group.json bun model/wiki/evaluate.ts test
done
python model/expanded/context.py
python model/wiki/train-ranker.py
bun model/wiki/calibrate-ranker.ts
for group in e j; do
  GRAMMEND_FROZEN_HAN_PAIRS=model/.corpus/legal/zh/$group.json bun model/wiki/evaluate.ts test
done
bun model/zhuyin/evaluate.ts test --learned-only
bun run check
bun run build
bun model/examples-regression.ts
```
