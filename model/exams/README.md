# 學測、會考與開放讀物校正模型

本版接續 21f692e，新增 158,803 句，歷次累計訓練 7,921,587 句。模型用於文字校正，評量項目是能否還原人為置入的錯字或錯誤詞形。這些分數無法推論學測或會考答題能力。

## 語料

[大考中心學測](https://www.ceec.edu.tw/xmfile?xsmsid=0J052424829869345634)與[臺師大心測中心會考](https://cap.rcpet.edu.tw/examination.html)各 28 份，共 56 份正式試卷，涵蓋國文（國綜）、英文（會考閱讀）、社會、自然。民國 109 至 114 年的 48 份用於訓練，115 年的 8 份只供測試。各科逐份筆數見[中文](zh.json)及[英文](en.json)。

| 來源 | 中文訓練 | 英文訓練 | 中文保留 | 英文保留 |
|---|---:|---:|---:|---:|
| 學測 | 530 | 59 | 90 | 8 |
| 會考 | 537 | 75 | 77 | 14 |
| 中文維基教科書 | 117,541 | 0 | 0 | 0 |
| Project Gutenberg 公版作品 10 部 | 0 | 40,061 | 0 | 0 |
| 合計 | 118,608 | 40,195 | 167 | 22 |

- 依[著作權法第 9 條第 1 項第 5 款](https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=J0070017&flno=9)選取依法舉辦的考試試題。只從題號與選項之間擷取問句，過濾引文、圖像、選項及填空，不打包原卷、答案或閱讀篇章。PDF 排版和自動切句可能造成片段不完整，部分題幹仍提及附圖或文章。
- [中文維基教科書](https://zh.wikibooks.org/)使用[維基媒體資料庫備份](https://dumps.wikimedia.org/zhwikibooks/latest/)，限主命名空間，清除標記、分句後以 OpenCC 轉為臺灣繁體。貢獻者及修訂紀錄可由 public/wiki-context-articles.txt.gz 內的 oldid 連結查得，採 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。
- [Project Gutenberg](https://www.gutenberg.org/)的公版英文原著涵蓋小說、推理、科幻及童話。去掉發行說明後擷取完整句子。作品名稱、作者、下載位置與全部 67 份原始檔的 SHA-256 見[來源表](sources.json)。
- 正規化後保留字母和數字，依句子指紋排除與舊語料及這批資料重複的句子，跨年相同題幹優先保留在測試組。無法排除相近的句型、改寫或轉述。

## 同題比較

用上版模型的候選字表生成固定同音替換題，英文則擾動動詞詞形。正確命中須有一項建議的首選能單獨還原整句。原句標記表示在未擾動的句子上提出建議，未逐句人工確認。比較結果同時反映語料、詞頻表容量與校準的變動。

| 測試 | 上版命中 | 本版命中 | 原句標記或負例誤轉 |
|---|---:|---:|---:|
| 115 年中文題幹 | 42 / 167（25.15%） | 67 / 167（40.12%） | 0 → 0 |
| 115 年英文題幹 | 9 / 22（40.91%） | 8 / 22（36.36%） | 3 → 3 |
| 台灣政府語料中文 | 7,232 / 17,078 | 7,430 / 17,078 | 87 → 73 |
| 台灣政府語料英文 | 935 / 1,224 | 931 / 1,224 | 229 → 229 |
| 多來源中文 | 4,101 / 9,890 | 4,168 / 9,890 | 35 → 34 |
| 多來源英文 | 7,017 / 10,000 | 7,022 / 10,000 | 1,828 → 1,831 |
| 注音鍵碼 | 828 / 1,440 | 858 / 1,440 | 0 → 0（1,018 個負例） |

英文保留題僅 22 句，少命中 1 句。台灣政府英文亦少命中 4 句，未見全面改善。初次以 0.006 續訓後發現原句標記增加，改用既有多來源與政府開發集比較更新幅度。各組以命中數減原句標記數，除以組內題數後等權平均，選用 0.00015。詳見[開發集紀錄](english-dev.json)。英文拼字表及注音偵測與排序權重沿用上版。中文詞頻表擴至 65 萬雙字、240 萬三字與 120 萬四字組，中文排序模型重訓後以開發集校準。

## 大小及重現

未壓縮的 src/data 全目錄共 38,770,935 bytes，包含字典、權重及輔助程式。測試 tests/unit/model-size.test.ts 會檢查 150,000,000 bytes 上限。整站建置含來源索引共 45,171,248 bytes。

現成權重可直接執行 bun install 後使用 bun run check 和 bun run build。重訓需從獨立的 21f692e 權重與[前輪快取](../taiwan/README.md)開始，搭配本版腳本及 Python 3.12、NumPy、OpenCC、PyArrow、Poppler pdftotext、curl、Bun 1.4.4。BASE 指向 60f1369 的語料工作區。舊語料及原卷均未放入專案封裝。線上來源可能更新，檔案雜湊不同時需使用相同版本的快照。

```sh
export GRAMMEND_EXAMS=1 OPENBLAS_NUM_THREADS=1
python model/exams/fetch.py
python model/exams/prepare_exams.py zh "$BASE"
python model/exams/prepare_exams.py en "$BASE"
python model/exams/merge.py
python model/exams/cases.py
bun -e 'import {benchmark} from "./model/wiki/benchmark"; import {readWikiModel} from "./src/core/wiki-context"; const m=readWikiModel(await Bun.file("src/data/wiki-context.bin").arrayBuffer()); const pairs=await benchmark("test",m.homophones,new URL("./model/.corpus/exams/zh/sentences.tsv.gz",import.meta.url)); await Bun.write("model/.corpus/exams/zh/pairs.json",JSON.stringify(pairs))'
export GRAMMEND_FROZEN_HAN_PAIRS=model/.corpus/exams/zh/pairs.json
export GRAMMEND_MULTISOURCE_ENGLISH_CASES=model/.corpus/exams/en/cases-test.jsonl
bun model/wiki/evaluate.ts test
bun model/english/evaluate.ts test
python model/expanded/context.py
python model/wiki/train-ranker.py
bun model/wiki/calibrate-ranker.ts
python model/exams/select_rate.py
bun model/wiki/evaluate.ts test
bun model/english/evaluate.ts test
bun model/zhuyin/evaluate.ts test --learned-only
```
