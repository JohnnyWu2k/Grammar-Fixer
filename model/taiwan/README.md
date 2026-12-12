# 台灣政府公開語料訓練

本輪從 33 個政府開放資料集取得 142,784 句訓練語料。中文 133,239 句，英文 9,545 句。另留 17,838 句開發、18,302 句測試。相較於 2f802c9，累計訓練句數增至 7,762,784。資料集內的例句屬公開機關文字，體裁以官方新聞稿為主。

新聞稿、研究報導、消費者保護、食藥闢謠、文化及景點介紹來自行政院、外交部、中研院、食藥署、客委會及地方政府等。新北市政府新聞稿提供 55,797 句，占新增中文訓練句約 42%。各筆來源依政府資料開放授權條款第 1 版或 CC0 使用，提供機關與原始下載位置見[來源清單](sources.json)。資料經移除標記、篩選、分句、去重及模型訓練處理。[政府開放資料授權](https://data.gov.tw/license) · [CC0](https://creativecommons.org/publicdomain/zero/1.0/)

公視服務條款要求使用者取得同意，中央社將新聞列入授權服務。這輪未取得兩家媒體的訓練授權，採集器只讀取來源清單中的政府資料。[公視服務條款](https://news.pts.org.tw/service/2025-07-29) · [中央社產品授權服務](https://www.cna.com.tw/about/product.aspx)

## 同題測試

由完整內文指紋分配訓練、開發與測試，排除與歷次語料正規化相同的句子。相同新聞的改寫或相似公文用語仍可能跨組。以訓練前模型生成固定同音替換題，英文使用原有拼字及動詞擾動程式。首選建議須單獨還原整句才算命中。原句被標記代表模型或規則提出建議，原句未逐句人工判定。

| 台灣資料測試 | 上輪首選命中 | 本輪首選命中 | 原句被標記 |
|---|---:|---:|---:|
| 繁中同音 | 3,831 / 17,078（22.43%） | 7,232 / 17,078（42.35%） | 114 → 87 |
| 英文拼字 | 581 / 612 | 581 / 612 | 119 → 114 |
| 英文動詞 | 319 / 612 | 354 / 612 | 116 → 115 |
| 英文合計 | 900 / 1,224（73.53%） | 935 / 1,224（76.39%） | 235 → 229 |

原多來源保留集的繁中同音命中從 3,855 增至 4,101 / 9,890，原句標記維持 35 / 10,000。英文合計從 7,021 降至 7,017 / 10,000，原句標記從 1,779 增至 1,828。注音鍵碼共用更新後的中文詞頻表，沿用既有排序與偵測權重，命中從 830 降至 828 / 1,440，1,018 個負例均未誤轉。英文這次接續訓練動詞排序，沿用原拼字權重。

## 資料與重現

中文、英文壓縮 TSV 各有三欄，依序為 train、dev 或 test 切分，資料集編號與內文指紋，以及原文句子。只使用 train 訓練。逐來源數量見[中文統計](zh.json)及[英文統計](en.json)。依來源編號 N 到 https://data.gov.tw/dataset/N 查詢資料集。139722 與 178226 下載逾時，分別採前 12,000 與 400 個完整物件，以內文序列雜湊核對。其餘 31 份核對原始檔 SHA-256。來源網站會更新，重現本輪須使用相同快照或已切分語料。

使用 2f802c9 的起始權重及[上一輪快取](../expanded/README.md)，在獨立工作區執行。BASE 為 60f1369 的基準工作區。原始檔按資料集編號放入 model/.corpus/taiwan/raw/。使用本次已切分資料時，將 zh、en 目錄放入 model/.corpus/taiwan/，可直接從 merge.py 開始。繁中門檻以既有開發集校準。

```sh
bun model/english/inputs.ts > model/.corpus/taiwan/inputs.json
python model/taiwan/collect.py zh "$BASE"
python model/taiwan/collect.py en "$BASE"
python model/taiwan/merge.py
export GRAMMEND_TAIWAN=1
export OPENBLAS_NUM_THREADS=1
python model/english/cases.py test --taiwan
bun -e 'import {benchmark} from "./model/wiki/benchmark"; import {readWikiModel} from "./src/core/wiki-context"; const m=readWikiModel(await Bun.file("src/data/wiki-context.bin").arrayBuffer()); const pairs=await benchmark("test", m.homophones, new URL("./model/.corpus/taiwan/zh/sentences.tsv.gz",import.meta.url)); await Bun.write("model/.corpus/taiwan/zh/pairs.json",JSON.stringify(pairs))'
python model/expanded/context.py
python model/wiki/train-ranker.py
bun model/wiki/calibrate-ranker.ts
bun model/english/train-verbs.ts 1
GRAMMEND_FROZEN_HAN_PAIRS=model/.corpus/taiwan/zh/pairs.json bun model/wiki/evaluate.ts test
GRAMMEND_MULTISOURCE_ENGLISH_CASES=model/.corpus/taiwan/en/cases-test.jsonl bun model/english/evaluate.ts test
```
