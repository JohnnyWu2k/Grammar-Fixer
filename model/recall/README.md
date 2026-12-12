# 繁中同音字建議的信心模型

接續 208da87。固定多來源中文測試中，9,890 個人為置入單一同音錯字的句子有 8,176 句能被某項建議的首選還原（82.67%）。上版為 4,176 句（42.22%）。同一萬句未擾動原文中，有建議的原句從 34 增到 95（0.34% → 0.95%）。原文未經逐句人工確認，標記數是誤報的近似值。

模型在使用者勾選本機繁中同音字功能後啟用。建議需逐筆確認。英文、注音鍵碼和原有詞頻表未重訓。未壓縮的 src/data 全部資產共 38,819,198 bytes。使用新版時需連同 src/core 及 JSON 權重一起建置。

## 新增語料與訓練

使用 2026 年 12 月的[中文維基新聞公開快照](https://dumps.wikimedia.org/zhwikinews/latest/zhwikinews-latest-pages-articles.xml.bz2)。[雜湊與筆數](news.json)固定來源版本。維基新聞及其貢獻者依 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)提供文字，詳見[版權資訊](https://zh.wikinews.org/wiki/Wikinews:版權資訊)。文章修訂與作者歷史可從 public/wikinews-revisions.txt.gz 的連結查閱。新聞文字用於學習語言搭配，報導內容未逐條查證。

清除標記，以 OpenCC 轉為臺灣繁體，每篇最多選六句。排除與前輪中文快取正規化後相同的句子，依修訂編號分組。共 8,703 篇、36,909 句訓練、4,124 句開發。仍可能有相似的報導或改寫。這批資料訓練信心模型，不重複計入原詞頻表。中英文歷輪累計訓練句數 8,079,763。

沿用原候選排序，從新聞原句與人工同音替換句取得 132,537 筆候選，其中 34,171 筆能還原原句。用前後二、三字詞頻、字頻、候選分差及鄰近詞組等 42 項特徵訓練 80 棵梯度提升樹。以原多來源開發集與新聞開發集選擇兩者中較低命中率最高的門檻。原句標記預算由先前的 0.5% 放寬為 1.3%，錯句額外建議數上限由每百句約 1 筆放寬為 2 筆。[開發結果](selection.json)中，兩組分別還原 8,124 / 9,901 和 3,458 / 4,124。測試資料不參與本輪訓練及門檻搜尋。

## 固定題組核對

[更嚴格的比較](verification.jsonl)中，只看畫面順序第一個建議的首選可還原 8,140 / 9,890（82.31%）。要求整句只出現一項建議且首選正確，可還原 8,100 句（81.90%）。另用相同開發預算重新設定舊線性模型門檻，簡化估計未扣掉保護區及規則重疊，實測還原 6,902 句（69.79%），原句標記 109 句。改善同時來自新信心模型與放寬門檻。

| 固定測試集 | 上版命中 | 本版命中 | 原句標記變化 |
|---|---:|---:|---:|
| 多來源繁中 | 4,176 / 9,890 | 8,176 / 9,890 | 34 → 95 |
| 政府中文 | 7,678 / 17,078 | 14,627 / 17,078 | 74 → 352 |
| 學測及會考 | 76 / 167 | 143 / 167 | 0 → 4 |
| 國考 | 62 / 136 | 120 / 136 | 0 → 2 |
| 憲法法庭 | 132 / 256 | 227 / 256 | 1 → 4 |
| 刑事 | 69 / 175 | 150 / 175 | 1 → 7 |
| 民事 | 10 / 23 | 17 / 23 | 0 → 0 |
| 行政 | 24 / 57 | 51 / 57 | 0 → 0 |
| 新增考試 | 264 / 543 | 471 / 543 | 0 → 5 |
| 法律與政府問答等 | 2,711 / 4,612 | 4,235 / 4,612 | 2 → 15 |
| 人工中文例句 | 2 / 9 | 5 / 9 | 0 → 0 |

上表沿用[前版](../public/README.md)測試定義。民事僅 23 句，刑事原句標記達 4%。人工及民事小樣本未達 75%。主要測試固定使用人為置入的單字同音替換，和訓練時的擾動類型相同，無法推估真實文章、非同音字、漏字、多處同時出錯或答題正確率。

## 重現

使用 Python 3.12、NumPy、scikit-learn 1.8.0、PyArrow、OpenCC、Bun 1.4.4。需上版快取，包括 legal/previous.bin、legal/zh、public/combined、原多來源句庫和固定配對檔。模型隨專案附上，使用時無須下載訓練語料。把快照儲存於 model/.corpus/recall/news.bz2，MIXED 指向固定的 multisource-zh.json。

```sh
set -o pipefail
python model/recall/news.py
bun model/recall/features.ts | OMP_NUM_THREADS=2 python model/recall/fit.py
bun model/recall/calibrate.ts > model/.corpus/recall/dev.json
bun model/recall/calibrate.ts --news > model/.corpus/recall/local.json
python model/recall/select.py
GRAMMEND_FROZEN_HAN_PAIRS="$MIXED" bun model/wiki/evaluate.ts test
bun model/recall/verify.ts "$MIXED"
bun model/public/evaluate.ts
bun run check
bun run build
bun model/examples-regression.ts
```
