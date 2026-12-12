# 英格蘭全國課程測驗與英文動詞校正

以 7798d23 為基準。沿用英文詞頻、動詞排序及拼字模型，重訓動詞建議的信心分類器，同時取消原有的正分差下限。繁中、注音模型未變。未壓縮 src/data 共 38,940,027 bytes。

## 英文來源與分組

[英國教育部門公布的試卷](https://www.gov.uk/government/collections/national-curriculum-assessments-practice-materials)涵蓋英格蘭 Key Stage 2 全國測驗與 Key Stage 1 選用測驗。使用英語文法、拼字施測稿和數學推理。© Crown copyright. Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).

[21 份來源及 PDF 雜湊](sources.json)和[各份句數與擾動數](counts.json)可核對。只採選定的題幹、例句和聽寫句，排除閱讀篇章、圖像與標誌。PDF 自動抽取可能有殘句。先保留 2026 年 7 份共 191 句，每句生成一題。2024、2025 年共 14 份有 335 句，生成 2,047 種動詞擾動。依英文小寫字母和數字去重，比對本機既有評測、手寫句及維基信心訓練集。題型相似性及較早詞頻模型的語料重疊仍有可能。

另沿用 120,000 組維基英文擾動，從既有訓練分組補抽 25,000 句通用英文、9,545 句臺灣政府英文、15,000 句考試與讀物語料。後三組可能曾用於第一階段排序訓練。這些重用資料與合成擾動不計為新來源句數。

## 權重與選擇

[分類器](../../src/data/english-verb-trees.json)使用 66 個特徵，含動詞角色、詞頻、分差和局部語境。共 246,831 筆候選，111,112 筆能還原原句。英格蘭題目貢獻 2,951 筆，訓練權重為一般樣本的 3 倍。120 棵梯度提升樹，學習率 0.09，每棵至多 23 葉，最少 45 筆，L2 為 2，種子 204。特徵轉成 Float32，偏置加各樹葉值達 −0.30 即通過信心判斷。

[門檻搜尋](selection.json)以一萬句開發原文最多 450 個動詞候選為限，最大化還原數減去錯誤建議數的四分之一。該計數在合併規則前取得。先前較寬鬆的試驗在多來源題達 74.36%，但原句標記率升至 24.30%，因此收緊預算。開發時曾查看固定評測表現，這些比較不屬於完全盲測。

## 固定題組

[舊版](before.jsonl)與[新版](after.jsonl)逐行順序如下。每題人工置入一處拼字或動詞錯誤，任一建議首選單獨還原整句算命中。原句標記包含規則及拼字等建議，僅為誤報近似值。動詞擾動有時仍符合文法。結果同時反映資料、分類器和門檻變更。

| 題組 | 題數 | 命中前後 | 原句標記前後 |
|---|---:|---:|---:|
| 英格蘭 2026 動詞 | 191 | 83 → 89 | 40 → 32 |
| 多來源英文 | 10,000 | 7,022 → 7,075 | 1,831 → 1,752 |
| 臺灣政府英文 | 1,224 | 931 → 929 | 229 → 218 |
| 臺灣學測及會考英文 | 22 | 8 → 8 | 3 → 2 |
| 英文封存 | 15,000 | 10,509 → 10,547 | 3,274 → 3,202 |
| 手寫英文 | 32 | 25 → 25 | 4 → 3（48 句原文） |
| 開發集 | 10,000 | 7,063 → 7,089 | 1,777 → 1,711 |

## 重現

從專案根目錄執行，需先備妥既有英文、expanded、taiwan、exams 語料快取及獨立多來源測試檔。使用 Bun、curl、Poppler pdftotext、Python、NumPy 及 scikit-learn 1.8.0。已快取的抽取文字會重用，首次下載會驗證 PDF 雜湊。原始試卷及逐句語料不納入 Git。

```sh
python model/uk/prepare.py
python model/uk/train.py
MIXED_EN=../Grammend-cross-domain/model/.corpus/english/cases-test.jsonl bash model/uk/evaluate.sh rerun
bun run check
bun run build
```
