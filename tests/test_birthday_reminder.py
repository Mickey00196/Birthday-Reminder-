import os
import sys
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import birthday_reminder as br  # noqa: E402

CSV = """# commentaar
naam,verjaardag,telefoon,notitie
Anna de Vries,14-12-1995,0612345678,collega
Bram,14/12,,
Schrikkel Sam,29-02-2000,,
Fout Frits,31-02-1990,,
,01-01-2000,,
Iso Ine,1990-03-05,+31 6 11122233,
"""


class Tests(unittest.TestCase):
    def setUp(self):
        self.friends = br.load_friends(CSV)

    def test_load_skips_invalid_and_empty(self):
        self.assertEqual([f.name for f in self.friends], ["Anna de Vries", "Bram", "Schrikkel Sam", "Iso Ine"])
        self.assertEqual((self.friends[3].day, self.friends[3].month, self.friends[3].year), (5, 3, 1990))

    def test_birthdays_today(self):
        names = [f.name for f in br.birthdays_today(self.friends, date(2026, 12, 14))]
        self.assertEqual(names, ["Anna de Vries", "Bram"])
        self.assertEqual(br.birthdays_today(self.friends, date(2026, 12, 15)), [])

    def test_leap_day(self):
        sam = self.friends[2]
        self.assertTrue(br.is_birthday(sam, date(2027, 2, 28)))
        self.assertFalse(br.is_birthday(sam, date(2028, 2, 28)))
        self.assertTrue(br.is_birthday(sam, date(2028, 2, 29)))

    def test_messages(self):
        anna = self.friends[0]
        today = date(2026, 12, 14)
        text = br.build_whatsapp_text(anna, today)
        self.assertIn("Anna de Vries wordt vandaag 31", text)
        self.assertIn("Notitie: collega", text)
        self.assertIn("https://wa.me/31612345678?text=", text)
        self.assertIn("Anna", br.suggest_message(anna, today))
        mail = br.build_email(anna, today, "a@example.com", "b@example.com")
        self.assertIn("31", mail["Subject"])

    def test_whatsapp_link_formats(self):
        self.assertTrue(br.whatsapp_link("+31 6 11122233", "hoi").startswith("https://wa.me/31611122233?"))
        self.assertTrue(br.whatsapp_link("0031611122233", "hoi").startswith("https://wa.me/31611122233?"))

    def test_main_dry_run(self):
        os.environ.update({"FRIENDS_CSV": CSV, "TODAY": "2026-12-14", "DRY_RUN": "1"})
        try:
            self.assertEqual(br.main(), 0)
        finally:
            for k in ("FRIENDS_CSV", "TODAY", "DRY_RUN"):
                os.environ.pop(k, None)


if __name__ == "__main__":
    unittest.main()
