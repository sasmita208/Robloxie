import unittest
from unittest.mock import patch

from matching import ImpossibleMatchingError, draw_assignments, repair_dropout


class MatchingTests(unittest.TestCase):
    def assert_valid_draw(self, assignments, participants, forbidden_pairs=()):
        self.assertCountEqual(assignments.keys(), participants)
        self.assertCountEqual(assignments.values(), participants)
        blocked = {frozenset(pair) for pair in forbidden_pairs}
        for giver, recipient in assignments.items():
            self.assertNotEqual(giver, recipient)
            self.assertNotIn(frozenset((giver, recipient)), blocked)

    def test_two_participants_exchange_gifts(self):
        self.assertEqual(draw_assignments(["A", "B"]), {"A": "B", "B": "A"})

    def test_draw_enforces_all_assignment_rules(self):
        participants = ["A", "B", "C", "D", "E"]
        forbidden = [("A", "B"), ("B", "C")]
        self.assert_valid_draw(draw_assignments(participants, forbidden), participants, forbidden)

    def test_draw_undoes_a_dead_end(self):
        participants = ["A", "B", "C", "D", "E"]
        forbidden = [("A", "E"), ("B", "E"), ("C", "D")]
        # Keep candidate order fixed. With E -> C and A -> B, B first tries A.
        # That choice leaves a dead end, so the search must undo it and try D.
        with patch("matching.SystemRandom") as rng:
            rng.return_value.shuffle.return_value = None
            assignments = draw_assignments(participants, forbidden)
        self.assert_valid_draw(assignments, participants, forbidden)
        self.assertEqual(assignments["B"], "D")

    def test_draw_can_be_impossible_even_if_every_giver_has_options(self):
        with self.assertRaises(ImpossibleMatchingError):
            draw_assignments(["A", "B", "C"], [("A", "B")])

    def test_empty_and_single_person_draws_are_impossible(self):
        for participants in ([], ["A"]):
            with self.subTest(participants=participants):
                with self.assertRaises(ImpossibleMatchingError):
                    draw_assignments(participants)

    def test_rejects_duplicate_ids(self):
        with self.assertRaises(ValueError):
            draw_assignments(["A", "A", "B"])

    def test_rejects_forbidden_pair_with_unknown_id(self):
        with self.assertRaises(ValueError):
            draw_assignments(["A", "B"], [("A", "C")])

    def test_direct_repair_changes_only_the_displaced_giver(self):
        original = {"A": "B", "B": "C", "C": "D", "D": "A"}
        snapshot = original.copy()
        repaired, method = repair_dropout(original, "B", [("B", "D")])
        self.assertEqual(method, "direct")
        self.assertEqual(repaired, {"A": "C", "C": "D", "D": "A"})
        self.assertEqual(original, snapshot)

    def test_recovery_maximizes_legal_preferences_when_they_cannot_all_be_kept(self):
        participants = ["A", "B", "C", "D"]
        forbidden = [("A", "B")]
        preferred = {"A": "C", "C": "B", "D": "C"}
        assignments = draw_assignments(participants, forbidden, preferred=preferred)
        self.assert_valid_draw(assignments, participants, forbidden)
        self.assertEqual(sum(assignments[giver] == recipient for giver, recipient in preferred.items()), 2)

    def test_redraw_changes_at_least_one_assignment(self):
        original = {"A": "B", "B": "C", "C": "A"}
        redrawn = draw_assignments(
            list(original),
            preferred=original,
            max_preserved=len(original) - 1,
        )
        self.assert_valid_draw(redrawn, list(original))
        self.assertNotEqual(redrawn, original)

    def test_redraw_without_an_alternative_is_impossible(self):
        original = {"A": "B", "B": "A"}
        with self.assertRaises(ImpossibleMatchingError):
            draw_assignments(
                list(original),
                preferred=original,
                max_preserved=len(original) - 1,
            )

    def test_forbidden_redirect_uses_backtracking(self):
        original = {"A": "B", "B": "C", "C": "D", "D": "E", "E": "A"}
        forbidden = [("A", "C")]
        repaired, method = repair_dropout(original, "B", forbidden)
        self.assertEqual(method, "backtracking")
        self.assert_valid_draw(repaired, ["A", "C", "D", "E"], forbidden)

    def test_self_assignment_redirect_uses_backtracking(self):
        original = {"A": "B", "B": "A", "C": "D", "D": "C"}
        repaired, method = repair_dropout(original, "B")
        self.assertEqual(method, "backtracking")
        self.assert_valid_draw(repaired, ["A", "C", "D"])

    def test_dropout_can_make_draw_impossible(self):
        original = {"A": "B", "B": "C", "C": "D", "D": "A"}
        with self.assertRaises(ImpossibleMatchingError):
            repair_dropout(original, "B", [("A", "C")])

    def test_dropout_leaving_one_person_is_impossible(self):
        with self.assertRaises(ImpossibleMatchingError):
            repair_dropout({"A": "B", "B": "A"}, "B")

    def test_rejects_unknown_dropout(self):
        with self.assertRaises(ValueError):
            repair_dropout({"A": "B", "B": "A"}, "C")

    def test_rejects_existing_duplicate_recipients(self):
        with self.assertRaises(ValueError):
            repair_dropout({"A": "B", "B": "A", "C": "B"}, "C")

    def test_rejects_existing_illegal_assignments(self):
        bad_draws = [
            ({"A": "A", "B": "C", "C": "B"}, []),
            ({"A": "B", "B": "A", "C": "D", "D": "C"}, [("B", "A")]),
        ]
        for assignments, forbidden in bad_draws:
            with self.subTest(assignments=assignments, forbidden=forbidden):
                with self.assertRaises(ValueError):
                    repair_dropout(assignments, "C", forbidden)
