import unittest
from prepare_civil import extract, family


class CivilTests(unittest.TestCase):
    def test_old_and_nested_layouts(self):
        principle = "按當事人主張有利於己之事實者，就其事實有舉證之責任。"
        for body in (principle, "<div>按當事人主張有利於己之事實者，</div><div>就其事實有舉證之責任。</div>"):
            page = '<div class="col-td jud_content"><table><tr><td class="tab_content">法院民事判決\n理由' + body + '</td></tr></table></div>'
            self.assertEqual(list(extract(page)), [principle])

    def test_header_and_disputed_facts(self):
        page = ("法院民事判決原告王小明被告李小華理由"
                "王小明主張依照法律規定得請求損害賠償。"
                "原告請求被告依契約給付尚未支付之利息。"
                "兩造依買賣契約約定給付之價金為100萬元。")
        self.assertEqual(list(extract(page)), [])

    def test_orders_are_not_judgments(self):
        self.assertEqual(list(extract("法院民事裁定理由法律規定之事項應以裁定為之。")), [])

    def test_same_case_group(self):
        self.assertEqual(family("TPDV,113,訴,20,20240110,1"), family("TPDV,113,訴,20,20240815,2"))
        self.assertNotEqual(family("TPDV,113,訴,20,20240110,1"), family("KSDV,113,訴,20,20240110,1"))


if __name__ == "__main__":
    unittest.main()
