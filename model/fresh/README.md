# 多來源校正模型實驗

起點為 Grammend 的 `60f1369`。使用同一套字典、模型架構及推論入口，從新收集的句子估計詞頻、上下文特徵和排序權重。繁中同音與注音共用中文語料，因此中文句數只計一次。

## 資料來源

| 來源 | 內容與來源識別 |
| --- | --- |
| Tatoeba | 英語與華語例句、口語問答。下載 eng、cmn 的 sentences_detailed.tsv.bz2。逐句保留 ID 和貢獻者，以貢獻者分組。[下載](https://downloads.tatoeba.org/exports/per_language/) |
| Global Voices | OPUS 2018Q4 的英繁雙語新聞、訪談和公民媒體報導。依 XML 對齊檔還原文章邊界，以文章分組。[下載](https://object.pouta.csc.fi/OPUS-GlobalVoices/v2018q4/moses/en-zht.txt.zip) |
| MDN | 技術手冊與教學中的散文。依頁面分組。英文快照 be35405059b9fb289689a9c168e0833fb76faa29，繁中快照 6d899d5c248f7f9efed1d130370a2683221b88eb。[英文](https://github.com/mdn/content) · [繁中](https://github.com/mdn/translated-content) |
| Wikipedia | 使用分支文件所列的固定中英快照，改讀英文 0、2、3 和中文 0 分片，依文章 ID 分組。採集器達到各切分目標即停止讀取。[英文快照](https://huggingface.co/datasets/wikimedia/wikipedia/tree/ad5752b5e625abfcdeefe5ae0ad2c3721c4b2619/20231101.en) · [中文快照](https://huggingface.co/datasets/wikimedia/wikipedia/tree/5428a5d9ebb8d68732fc1227ebc5e8d5cec28592/20231101.zh) |

先核對舊語料雜湊，再排除舊維基訓練、開發、測試語料及手寫測試中的正規化相同句。比較鍵使用 Unicode NFKC、大小寫折疊及英數字元，中文經 OpenCC s2twp 轉換。英文略過前次 400 萬筆合成資料的全部開頭句式。此檢查可識別重複句，無法保證不同來源沒有語意近似的改寫。訓練用的拼錯字、動詞形式、繁中同音替換及注音鍵碼由程式產生。誤改率另用原句或負例測量。

## 重跑

在獨立的 60f1369 工作區依原版說明執行英文及中文 collect.py，再執行 english/cases.py test 和 zhuyin/cases.py 以重建封存資料。以下的 RAW 是存放原始檔的目錄，BASE 是該基準工作區。Bun 版本為 1.4.4。Python 需要 numpy、OpenCC、pyarrow。

依 sources.sha256 的檔名保存原始下載。mdn-en.tgz 和 mdn-intl.tgz 使用 GitHub codeload 的 main 封存，重跑時核對其 PAX comment 的版本與雜湊。wiki-en.parquet 與 wiki-zh.parquet 為分片 0。所有輸入均有 SHA-256；Tatoeba 的更新中匯出檔須使用相同快照。

```sh
bun model/english/inputs.ts > "$RAW/inputs.json"
python model/fresh/prepare.py zh "$RAW" "$BASE"
python model/fresh/prepare.py en "$RAW" "$BASE"
python model/wiki/train.py > model/wiki/weights-report.json
OPENBLAS_NUM_THREADS=1 python model/wiki/train-ranker.py > model/wiki/ranker-report.json
bun model/wiki/calibrate-ranker.ts
ZHUYIN_EXCLUDE_CASES="$BASE/model/.corpus" python model/zhuyin/cases.py > model/zhuyin/cases-report.json
python model/zhuyin/train-fourgrams.py > model/zhuyin/fourgrams-report.json
python model/zhuyin/train.py
python model/zhuyin/train-detector.py
python model/english/train.py
cp model/.corpus/english/weights.json model/english/weights-report.json
bun model/english/train-verbs.ts
python model/english/train-spelling.py
```

繁中封存題以原始模型的同音字集合生成，供兩個版本測同一組錯字。注音使用基準工作區原有的測試案例和雜湊。英文使用原有 15,000 題的 SHA-256。三者均維持原本的首選完整還原標準。


英文封存測試使用基準工作區的 model/.corpus/english/cases-test.jsonl。把檔案放到模型工作區的相同位置後執行 `bun model/english/evaluate.ts test`。測注音時設定 `GRAMMEND_BASELINE_ROOT="$BASE"` 再執行 `bun model/zhuyin/evaluate.ts test --learned-only`。多來源英文對照則在獨立工作區對新語料執行 english/cases.py test，以 GRAMMEND_MULTISOURCE_ENGLISH_CASES 指向該檔案。多來源注音使用新語料產生的 zhuyin-test.jsonl 和 cases-report.json。

繁中固定題可在原模型工作區用下列指令產生。重建多來源固定題時，在另一份相同版本的工作區改放新語料的 sentences.tsv.gz，使用相同的原模型權重產題。讓新模型的 GRAMMEND_FROZEN_HAN_PAIRS 指向對應檔案，再執行 `bun model/wiki/evaluate.ts test`。評估器核對題目雜湊。

```sh
bun -e 'import {benchmark} from "./model/wiki/benchmark"; import {readWikiModel} from "./src/core/wiki-context"; const model=readWikiModel(await Bun.file("src/data/wiki-context.bin").arrayBuffer()); await Bun.write("frozen-zh.json",JSON.stringify(await benchmark("test",model.homophones)))'
```
