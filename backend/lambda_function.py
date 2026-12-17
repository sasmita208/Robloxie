"""AWS Lambda entry point for the Day 1 Secret Santa backend."""

from matching import ImpossibleMatchingError, draw_assignments, repair_dropout


def lambda_handler(event, context):
    """Accept a JSON object with a draw or dropout action."""
    if not isinstance(event, dict):
        return {"ok": False, "error": "invalid_input", "message": "Event must be a JSON object."}

    action = event.get("action")
    forbidden_pairs = event.get("forbidden_pairs", [])
    try:
        if action == "draw":
            assignments = draw_assignments(event.get("participants"), forbidden_pairs)
            method = "backtracking"
        elif action == "dropout":
            assignments, method = repair_dropout(
                event.get("assignments"), event.get("dropout"), forbidden_pairs
            )
        else:
            raise ValueError("Action must be 'draw' or 'dropout'.")
    except ValueError as error:
        return {"ok": False, "error": "invalid_input", "message": str(error)}
    except ImpossibleMatchingError as error:
        return {"ok": False, "error": "no_matching", "message": str(error)}

    return {"ok": True, "assignments": assignments, "method": method}
