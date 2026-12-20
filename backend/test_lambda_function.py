import json
import unittest
from pathlib import Path

from lambda_function import lambda_handler


class LambdaHandlerTests(unittest.TestCase):
    def test_console_events(self):
        examples = {
            "draw.json": (True, "method", "backtracking"),
            "dropout-direct.json": (True, "method", "direct"),
            "dropout-backtracking.json": (True, "method", "backtracking"),
            "impossible.json": (False, "error", "no_matching"),
        }
        event_folder = Path(__file__).with_name("events")
        for filename, (ok, field, expected) in examples.items():
            with self.subTest(filename=filename):
                event = json.loads((event_folder / filename).read_text(encoding="utf-8"))
                result = lambda_handler(event, None)
                self.assertIs(result["ok"], ok)
                self.assertEqual(result[field], expected)

    def test_invalid_inputs_return_a_clear_error(self):
        invalid_events = [
            [],
            {"action": "unknown"},
            {"action": "draw"},
            {"action": "draw", "participants": ["A", " "]},
            {"action": "draw", "participants": ["A", "B"], "forbidden_pairs": None},
            {"action": "dropout", "assignments": {"A": "B", "B": "A"}},
        ]
        for event in invalid_events:
            with self.subTest(event=event):
                result = lambda_handler(event, None)
                self.assertFalse(result["ok"])
                self.assertEqual(result["error"], "invalid_input")
                self.assertTrue(result["message"])
