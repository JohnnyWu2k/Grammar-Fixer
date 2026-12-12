# 762 萬句擴充訓練

比較基準是四百萬句實驗 `6e50d05`。本次累計 250 萬句中文、512 萬句英文。新增句子取自 [固定快照清單](../fresh/sources.sha256) 的中英文維基第 0 分片。前一輪使用的對話、新聞及技術文件仍參與訓練。這次以擴大上下文覆蓋為主，維基占全部訓練句約 81%。同一篇文章可能提供多個句子。依文章的雜湊排除開發及測試分組，並比對兩輪歷史語料的正規化句子指紋。指紋無法排除所有語意相近的改寫。

## 模型

- 中文從合併後的語料重算二至四字詞頻，用排序後的整數陣列計數。繁中同音模型使用 42 萬組二字和 120 萬組三字上下文。以 35 萬多筆候選比較重新訓練，並在開發集選擇信心和候選分差門檻。
- 注音共用上述中文句子，另外使用 42 萬組四字上下文。鍵碼排序訓練從 2,400 例增至 4,800 例，共 78,236 組成對比較。訓練後補上「幸會」的完整詞條，避免被拆成單字。
- 英文從上輪量化動詞權重繼續訓練 150 萬句，涵蓋 3,158,726 個動詞位置。拼字排序從這批資料抽樣 499,950 句。英文基礎詞頻表沿用上輪版本。
- 另從 12 萬個新句子生成動詞替換題，連同原句產生 153,303 個候選樣本。以邏輯迴歸估計候選能還原整句的可能性。開發集使用舊版原句標記數與錯誤建議數為上限。加入保留 start work 等名詞用法的判斷。

## 評估

同一組首選建議須單獨還原整句。測試使用程式合成的拼字、動詞、繁中同音錯誤與鍵碼。原句被標記代表工具提出建議，原文未逐句人工判定。兩套測試沿用前輪題目和分母。各類變化同時受到資料、模型、信心門檻與詞條的影響。

### 多來源保留測試

| 任務 | 題數 | 上輪命中 | 本輪命中 | 首選命中率 | 原句或負例被標記 |
|---|---:|---:|---:|---:|---:|
| 繁中同音 | 9,890 | 3,135 | 3,855 | 31.70% → 38.98% | 71 → 35 / 10,000 |
| 注音鍵碼 | 1,440 | 797 | 830 | 55.35% → 57.64% | 0 → 0 / 1,018 |
| 英文拼字 | 5,000 | 4,575 | 4,575 | 91.50% → 91.50% | 907 → 884 / 5,000 |
| 英文動詞 | 5,000 | 2,388 | 2,446 | 47.76% → 48.92% | 906 → 895 / 5,000 |
| 英文合計 | 10,000 | 6,963 | 7,021 | 69.63% → 70.21% | 1,813 → 1,779 / 10,000 |

### 原封存測試

| 任務 | 題數 | 上輪命中 | 本輪命中 | 首選命中率 | 原句或負例被標記 |
|---|---:|---:|---:|---:|---:|
| 繁中同音 | 9,997 | 2,053 | 3,267 | 20.54% → 32.68% | 12 → 6 / 10,000 |
| 注音鍵碼 | 1,440 | 642 | 708 | 44.58% → 49.17% | 0 → 0 / 1,018 |
| 英文拼字 | 7,500 | 6,991 | 6,991 | 93.21% → 93.21% | 1,661 → 1,618 / 7,500 |
| 英文動詞 | 7,500 | 3,413 | 3,543 | 45.51% → 47.24% | 1,687 → 1,637 / 7,500 |
| 英文合計 | 15,000 | 10,404 | 10,534 | 69.36% → 70.23% | 3,348 → 3,255 / 15,000 |

繁中在兩組測試均有進步。更早的 60f1369 版在原封存題曾命中 4,655 題，仍高於本輪 3,267 題。英文拼字兩組均持平。手寫題的首選命中維持繁中 2/9、注音 31/36、英文 25/32，英文 48 句原句被標記由 3 增至 4。中文上下文表和注音四字表合計 14.30 MB，上輪約 5.48 MB。

TypeScript、183 項單元測試、182 個內建例句和正式建置全部通過。

## 重現

使用 Python 3.12、Bun 1.4.4、model/wiki/requirements.txt。依[上輪資料步驟](../fresh/README.md)準備 RAW 與 BASE，並保留四百萬句實驗的 model/.corpus 和 6e50d05 的訓練起始權重。請使用獨立工作區，訓練程式會寫入模型檔。本輪在訓練完後才加入「幸會」與 work 用法保護，精確重建時在訓練及校準完成後套用這兩項變更。

```sh
export OPENBLAS_NUM_THREADS=1
export GRAMMEND_EXPANDED=1
python model/expanded/expand.py zh "$RAW" "$BASE"
python model/expanded/expand.py en "$RAW" "$BASE"
python model/expanded/context.py
python model/wiki/train-ranker.py
bun model/wiki/calibrate-ranker.ts
ZHUYIN_EXCLUDE_CASES="$BASE/model/.corpus" python model/zhuyin/cases.py
python model/zhuyin/train.py
python model/zhuyin/train-detector.py
python model/english/cases.py dev
ENGLISH_LEARNED_ONLY=1 ENGLISH_DEV_POLICY='{"contextMargin":3.3,"cueMargin":1.45,"runnerUpMargin":0.75}' bun model/english/evaluate.ts dev > model/expanded/english-dev-before.jsonl
bun model/english/train-verbs.ts 1
python model/english/train-spelling.py
python model/expanded/calibrate-english.py
python model/expanded/verb-cases.py "$RAW" "$BASE"
python model/expanded/train-confidence.py
python model/expanded/calibrate-confidence.py
bun run check
bun model/examples-regression.ts
bun run build
```

兩套評估沿用上輪固定題目與雜湊。各項結果保存在本目錄的 JSONL 檔。注音開發及測試案例已逐位元組核對。訓練語料與原始下載存於工作區，版本庫包含權重、來源索引、資料指紋及程式。
