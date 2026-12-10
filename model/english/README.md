# 英文拼字與動詞形式聯合模型

## 本輪擴充動詞候選與拼字排序

新版從相同的 100 萬訓練句學習遮住動詞後的上下文。兩輪共評分 4,277,384 個動詞位置及 19,244,498 個替代形式。新拼字排序獨立用 36,901 個有競爭候選的案例和 58,486 筆比較重訓。延續原先字詞頻率，再加入量化動詞權重，實際二進位檔 5,760,399 bytes，拼字排序權重 92 bytes。開發集用於設定門檻，保留助動詞和不定詞的形式限制，並防止在缺少時間線索時只更換 be 動詞時態。 [動詞訓練](verb-weights-report.json) · [拼字訓練](spelling-weights-report.json)

```sh
python model/english/collect.py --train 1000000
bun model/english/train-verbs.ts
python model/english/train-spelling.py
python model/english/cases.py test
git show 697aef46e7c4d4641cd6607a79cb963cd55e7127:src/data/english-context.bin > model/.corpus/english/previous-context.bin
ENGLISH_PREVIOUS_MODEL=model/.corpus/english/previous-context.bin bun model/english/evaluate.ts test
ENGLISH_PREVIOUS_MODEL=model/.corpus/english/previous-context.bin bun model/english/evaluate.ts handwritten
```

評估讀入原先固定的錯句，會核對測試檔 SHA-256。命中必須能用一筆首選建議完整還原原句。

| 封存測試 | 純規則 | 前版 | 新版 |
| --- | ---: | ---: | ---: |
| 拼字 | 6,839/7,500 | 7,004/7,500 | 7,005/7,500 |
| 動詞形式 | 315/7,500 | 490/7,500 | 3,590/7,500 |
| 合計 | 7,154/15,000 | 7,494/15,000 | 10,595/15,000 |
| 合計漏抓或首選錯誤 | 7,846 | 7,506 | 4,405 |
| 合計原句被標記 | 2,926/15,000 | 2,623/15,000 | 3,222/15,000 |
| 錯句上的錯誤建議筆數 | 4,440 | 3,936 | 5,014 |
| 手寫拼字 | 14/16 | 14/16 | 14/16 |
| 手寫動詞形式 | 5/16 | 6/16 | 10/16 |

動詞形式在模擬測試的首選成功率為 47.87%，比純規則相對提升 1,039.68%。合計為 70.63%，相對提升 48.10%，距離超過 50% 還差 137 題。拼字從 91.19% 升至 93.40%，少了 166 個漏抓或首選錯誤，約減少 25.11% 的剩餘錯誤。這項拼字基線即使全對也最多相對提升 9.67%。首選命中改善伴隨原句被標記與錯誤建議增加。實驗版維持預設關閉，每類仍保留原有規則。 [封存結果](retrained-evaluation.jsonl)

## 前版模型

使用固定版本的英文維基百科公開批次資料。雲端實際處理 **1,000,000 個去重句子**，涵蓋 171,278 篇文章。依文章 ID 切分，另留 15,000 句開發和 15,000 句測試。下載程式保留原始分片快取並核對 SHA-256，原始文章和句子留在本機快取。發布的模型附上來源文章 ID 及授權。 [Wikimedia 快照](https://huggingface.co/datasets/wikimedia/wikipedia/tree/ad5752b5e625abfcdeefe5ae0ad2c3721c4b2619/20231101.en) · [來源與授權](../../public/english-context-license.txt) · [資料報告](corpus-report.json)

每個訓練句產生一個模擬錯誤，50 萬例為拼字，50 萬例為動詞形式。拼字例含換位、漏字、多字及替換，動詞例在同一動詞的原形、過去式、過去分詞、現在分詞與第三人稱單數之間替換。訓練一組共用權重與部分動詞特徵，對共 1,190,786 組正誤候選最佳化排序。模型使用句中鄰近的二詞、三詞頻率，從語料學到 7,669 個原詞庫未收錄的字，以保留上下文支持的正字。其中詞彙量 22,779，權重與頻率表合計 **3,663,247 bytes**。 重跑後的權重 SHA-256 一致。 [權重報告](weights-report.json)

原有規則處理確定的拼字與文法。編輯器的「試用本機英文拼字與時態模型」可載入模型，在本機重新排序拼字候選，也能基於助動詞或明確時間線索補提動詞變化。模型改動的建議需逐筆確認。模型下載失敗會回到原有分析。

## 重現

在專案根目錄執行以下命令，需要 Bun 和 Python 3.12。

```sh
python3 -m venv model/.corpus/english-venv
source model/.corpus/english-venv/bin/activate
python -m pip install -r model/english/requirements.txt
python model/english/collect.py --train 1000000
python model/english/train.py
python model/english/cases.py test
bun model/english/evaluate.ts test
bun model/english/evaluate.ts handwritten
bun run check
bun run build
```

## 獨立評估

原句來自和訓練、開發文章分開的維基測試切分。每個句子只加一個模擬錯誤，第一候選必須單獨還原整句才算命中。原句只要收到任何建議，就算被標記，未逐句人工判斷原文是否確實無誤。

| 測試 | 規則 | 規則＋模型 |
| --- | ---: | ---: |
| 拼字首選命中 | 6,839/7,500（91.19%） | 7,004/7,500（93.39%） |
| 動詞形式首選命中 | 315/7,500（4.20%） | 490/7,500（6.53%） |
| 原句被標記 | 2,926/15,000 | 2,623/15,000 |
| 手寫拼字首選命中 | 14/16 | 14/16 |
| 手寫動詞首選命中 | 5/16 | 6/16 |

模型擅長拼字候選排序，動詞形式的召回仍低。模擬置換有時可能是語意不同的合法句子，其中亦包含模型刻意略過的無明確線索案例。尚未用真實使用者稿件評估。 [維基測試明細](evaluation.jsonl) · [手寫測試明細](handwritten-evaluation.jsonl)
