"""Draw and repair Secret Santa assignments using participant IDs."""

from random import SystemRandom


class ImpossibleMatchingError(Exception):
    """The inputs are valid, but no complete draw exists."""


def _validate_rules(participants, forbidden_pairs, directional_pairs):
    if not isinstance(participants, (list, tuple)) or any(
        not isinstance(person, str) or not person.strip() for person in participants
    ):
        raise ValueError("Participants must be a list of non-empty string IDs.")
    people = set(participants)
    if len(people) != len(participants):
        raise ValueError("Participant IDs must be unique.")
    if not isinstance(forbidden_pairs, (list, tuple)):
        raise ValueError("Forbidden pairs must be a list of pairs.")
    if not isinstance(directional_pairs, (list, tuple)):
        raise ValueError("Directional pairs must be a list of pairs.")

    blocked = {person: {person} for person in participants}
    for pair, bidirectional in (
        [(pair, True) for pair in forbidden_pairs] + [(pair, False) for pair in directional_pairs]
    ):
        if (
            not isinstance(pair, (list, tuple))
            or len(pair) != 2
            or any(
                not isinstance(person, str) or person not in people for person in pair
            )
            or pair[0] == pair[1]
        ):
            raise ValueError("Each forbidden pair must contain two different participant IDs.")
        first, second = pair
        blocked[first].add(second)
        if bidirectional:
            blocked[second].add(first)
    return blocked


def validate_assignment(assignments, participants, forbidden_pairs=(), directional_pairs=()):
    """Return whether a complete assignment satisfies all supplied matching rules."""
    blocked = _validate_rules(participants, forbidden_pairs, directional_pairs)
    if not isinstance(assignments, dict):
        return False
    people = set(participants)
    if set(assignments) != people or set(assignments.values()) != people:
        return False
    return all(recipient not in blocked[giver] for giver, recipient in assignments.items())


def _draw(
    participants,
    blocked,
    preferred=None,
    *,
    maximize_preserved=False,
    max_preserved=None,
):
    if len(participants) < 2:
        raise ImpossibleMatchingError("At least two participants are needed for a draw.")

    rng = SystemRandom()
    givers = list(participants)
    rng.shuffle(givers)
    choices = {}
    valid_preferences = {}
    for giver in givers:
        recipients = [person for person in participants if person not in blocked[giver]]
        rng.shuffle(recipients)
        # On a redraw, try an existing assignment first when it is still legal.
        previous = preferred.get(giver) if preferred else None
        if previous in recipients:
            valid_preferences[giver] = previous
            recipients.remove(previous)
            recipients.insert(0, previous)
        choices[giver] = recipients

    assignments = {}

    def search(remaining_givers, unused_recipients, minimum_kept, maximum_kept):
        if maximum_kept is not None and maximum_kept < 0:
            return False
        if not remaining_givers:
            return minimum_kept <= 0

        possible_kept = sum(
            valid_preferences.get(giver) in unused_recipients for giver in remaining_givers
        )
        if minimum_kept > possible_kept:
            return False

        available = {
            giver: [person for person in choices[giver] if person in unused_recipients]
            for giver in remaining_givers
        }
        # Handle the giver with the fewest options first to find dead ends sooner.
        giver = min(available, key=lambda person: len(available[person]))
        reachable_recipients = {person for options in available.values() for person in options}
        if len(reachable_recipients) < len(available):
            return False

        next_givers = [person for person in remaining_givers if person != giver]
        for recipient in available[giver]:
            assignments[giver] = recipient
            kept = int(valid_preferences.get(giver) == recipient)
            if search(
                next_givers,
                unused_recipients - {recipient},
                minimum_kept - kept,
                None if maximum_kept is None else maximum_kept - kept,
            ):
                return True
            del assignments[giver]
        return False

    if max_preserved is not None and (type(max_preserved) is not int or max_preserved < 0):
        raise ValueError("The maximum preserved-assignment count must be a non-negative integer.")
    maximum = min(max_preserved, len(valid_preferences)) if max_preserved is not None else None
    target = min(len(valid_preferences), maximum) if maximum is not None else len(valid_preferences)
    if not maximize_preserved:
        target = 0
    for minimum_kept in range(target, -1, -1):
        if search(givers, set(participants), minimum_kept, maximum):
            return assignments
    raise ImpossibleMatchingError("No complete draw satisfies these forbidden pairs.")


def draw_assignments(
    participants,
    forbidden_pairs=(),
    *,
    preferred=None,
    directional_pairs=(),
    max_preserved=None,
):
    """Assign unique recipients while optionally limiting preserved preferred pairs."""
    blocked = _validate_rules(participants, forbidden_pairs, directional_pairs)
    return _draw(
        participants,
        blocked,
        preferred=preferred,
        maximize_preserved=True,
        max_preserved=max_preserved,
    )


def repair_dropout(assignments, dropout, forbidden_pairs=(), *, directional_pairs=()):
    """Return (updated assignments, method) after removing a single participant."""
    if not isinstance(assignments, dict):
        raise ValueError("Assignments must be an object mapping each giver to a recipient.")
    participants = list(assignments)
    blocked = _validate_rules(participants, forbidden_pairs, directional_pairs)
    if not isinstance(dropout, str) or dropout not in assignments:
        raise ValueError("Dropout must be a participant in the existing assignments.")
    recipients = list(assignments.values())
    if any(not isinstance(person, str) for person in recipients) or (
        set(recipients) != set(participants)
    ):
        raise ValueError("Existing assignments must use each participant once as a recipient.")
    if any(recipient in blocked[giver] for giver, recipient in assignments.items()):
        raise ValueError("Existing assignments contain a self-assignment or forbidden pair.")

    remaining = [person for person in participants if person != dropout]
    if len(remaining) < 2:
        raise ImpossibleMatchingError("At least two participants must remain after a dropout.")

    replacement_giver = next(giver for giver in remaining if assignments[giver] == dropout)
    free_recipient = assignments[dropout]
    repaired = {giver: assignments[giver] for giver in remaining}
    if free_recipient not in blocked[replacement_giver]:
        repaired[replacement_giver] = free_recipient
        return repaired, "direct"

    return _draw(remaining, blocked, preferred=repaired), "backtracking"
