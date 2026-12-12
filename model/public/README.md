# 三類法院判決、大型考試和政府資料

由 abb4bd0 接續訓練，新增 117,762 句中文，累計中文 2,873,114 句，中英文歷次合計 8,042,854 句。重建中文與注音詞頻，重訓同音字排序，使用既有開發集校準。英文模型未變。src/data 全部檔案未壓縮共 38,770,943 bytes，整站建置含來源索引為 45,181,341 bytes。150 MB 限制由單元測試檢查。

## 來源範圍

[本輪清單](sources.json)列出 354 個已驗證檔案的原始網址、SHA-256 與分組句數，其中 316 個有訓練或測試句，空 counts 表示未採用。以下是實際進入訓練的來源。清單涵蓋選定的公開資料，各機關及考試尚未全數收錄。

| 類別 | 訓練來源 | 訓練句 | 保留句 |
|---|---:|---:|---:|
| 刑事 M | 60 件 | 496 | 175 |
| 民事 V | 4 件 | 12 | 23 |
| 行政 A | 13 件 | 170 | 57 |
| 分科測驗 ast | 24 份 | 551 | 131 |
| 指考 joint | 14 份 | 323 | 148 |
| 四技二專統測 4y | 20 份 | 654 | 163 |
| 二技統測 2y | 4 份 | 113 | 32 |
| 國考申論 national | 119 份 | 639 | 69 |
| 憲法及法律 law | 990 部 | 114,659 | 4,599 |
| 政府問答與新聞稿 agency | 5 組 | 145 | 13 |

- 從憲法法庭案件所列的確定終局裁判連至[司法院裁判書系統](https://judgment.judicial.gov.tw/FJUD/default.aspx)，取得 132 件判決，按案件留出測試。篩選法律論述，排除常見當事人標記、案號、地址和案情字詞。自動篩選無法保證完全去識別，不發佈判決全文或逐句語料。案件偏向涉及憲法爭議者，民事尤其少。
- [大考中心](https://www.ceec.edu.tw/xmfile?xsmsid=0J052427633128416650)分科測驗與指考、[技專校院入學測驗中心](https://www.tcte.edu.tw/)二技和四技二專統測採選定科目題幹，排除選項與長引文。[考選部](https://data.gov.tw/dataset/170565)新增 101 至 109 年部分國考申論卷。分科和統測保留 115 年，指考保留 110 年，本輪國考保留 109 年。部分指考原檔未能取得。
- [法務部](https://law.moj.gov.tw/api/Ch/Law/JSON)中文法律檔跳過標示廢止的法規，依整部法律分組。此來源占新增訓練句約 97.4%，近似條文可能跨組。另有數位發展部、內政部建築研究所和財政部關務署公開問答與新聞稿，按整筆紀錄切分。
- 官方文書、法律與考試題目參考[著作權法第 9 條](https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=J0070017&flno=9)，政府開放資料依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)。前輪資料保留，包括[學測、會考](../exams/README.md)、[國考、憲法法庭](../legal/README.md)及[政府開放資料](../taiwan/README.md)。供應方可能更新檔案，重現須使用相同快照。

## 同題校正測試

固定上版候選字與亂數種子，更換原文中一個同音字，檢查有無首選建議能單獨還原整句。原句標記指未置入錯字時有建議，未逐句人工確認。這項測試無法衡量答題或法律推理能力。新保留集共 5,410 句，不同分組已檢查文件與正規化句子不重複。原始分數見[訓練前](before.json)及[訓練後](after.json)。

| 題組 | 上版命中 | 本版命中 | 原句標記或負例誤轉 |
|---|---:|---:|---:|
| 刑事 | 54 / 175 | 69 / 175 | 1 → 1 |
| 民事 | 8 / 23 | 10 / 23 | 0 → 0 |
| 行政 | 20 / 57 | 24 / 57 | 0 → 0 |
| 新增考試 | 232 / 543 | 264 / 543 | 0 → 0 |
| 新增法律與政府 | 1,658 / 4,612 | 2,711 / 4,612 | 4 → 2 |
| 原學測會考 | 66 / 167 | 76 / 167 | 0 → 0 |
| 原國考 | 58 / 136 | 62 / 136 | 0 → 0 |
| 憲法法庭 | 101 / 256 | 132 / 256 | 1 → 1 |
| 原政府中文 | 7,408 / 17,078 | 7,678 / 17,078 | 72 → 74 |
| 多來源中文 | 4,151 / 9,890 | 4,176 / 9,890 | 34 → 34 |
| 注音鍵碼 | 858 / 1,440 | 856 / 1,440 | 0 → 0 |

## 重現

以本版程式與 abb4bd0 的 src/data 起始權重，在獨立工作區執行。依賴和 BASE 沿用[前輪說明](../legal/README.md)。既有 legal/combined 快取與本輪新增檔依序讀取，combined.json 的 SHA-256 對應兩個 gzip 檔順序串接後的內容。舊版資料、原始下載檔與測試句不在專案包內。

```sh
export GRAMMEND_PUBLIC=1 OPENBLAS_NUM_THREADS=1
python model/exams/fetch.py --public
python model/public/prepare_public.py "$BASE"
bun model/public/evaluate.ts --freeze > model/public/before.json
python model/expanded/context.py
python model/wiki/train-ranker.py
bun model/wiki/calibrate-ranker.ts
bun model/public/evaluate.ts > model/public/after.json
bun model/zhuyin/evaluate.ts test --learned-only
bun run check
bun run build
bun model/examples-regression.ts
```
