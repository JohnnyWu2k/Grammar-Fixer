# 英文拼字與動詞形式聯合模型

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
