import unittest

from evaluate_export import has_external_title


class ExternalRowTest(unittest.TestCase):
    header = "| Source | Target |\n| --- | --- |\n"

    def test_both_encodings_preserve_the_title(self):
        for title in (r"Has \| pipe", "Has &#124; pipe"):
            with self.subTest(title=title):
                self.assertTrue(has_external_title(self.header + f"| A | {title} |\n"))

    def test_an_absent_or_split_title_fails(self):
        for markdown in (self.header, self.header + "| A | Has | pipe |\n", "Has | pipe"):
            with self.subTest(markdown=markdown):
                self.assertFalse(has_external_title(markdown))


if __name__ == "__main__":
    unittest.main()
