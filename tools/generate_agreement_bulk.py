"""Generate deterministic synthetic agreement contrasts. Run from the repository root."""
import gzip
import json
from itertools import product
from pathlib import Path

from dataset import validate_record

ROLES = """assistant attendant caretaker clerk coordinator designer director editor engineer
facilitator guide instructor interpreter librarian manager mentor officer organizer planner
producer researcher reviewer specialist supervisor technician trainer volunteer writer""".split()
PLACES = """library|archive|museum|studio|office|workshop|town hall|visitor centre|clinic|theatre|school|college|community centre|warehouse|station|gallery|training centre|main building|annex|help desk""".split("|")
TIMES = """Every Monday|On most mornings|Before the doors open|During the afternoon shift|At the start of each week|After the morning meeting|Before lunch|At closing time|On busy days|Every other Friday""".split("|")
ACTIONS = """check/checks the schedule
read/reads the notices
review/reviews the plan
update/updates the calendar
inspect/inspects the equipment
file/files a report
prepare/prepares a checklist
return/returns the keys
sort/sorts the mail
collect/collects the forms
organize/organizes the supplies
print/prints the agenda
answer/answers questions
record/records attendance
count/counts the chairs
arrange/arranges the tables
label/labels the boxes
compare/compares the estimates
sign/signs the register
revise/revises the instructions
test/tests the microphone
unlock/unlocks the cupboard
photocopy/photocopies the handouts
carry/carries the folders
distribute/distributes the badges
examine/examines the receipts
write/writes a summary
send/sends a reminder""".splitlines()
# One stable group per grammatical frame across all lexical substitutions.
FRAMES = [
    ("one-of", "one of the {r}s", True),
    ("each-of", "each of the {r}s", True),
    ("both-of", "both of the {r}s", False),
    ("several-of", "several of the {r}s", False),
    ("every", "every {r}", True),
    ("all", "all the {r}s", False),
    ("with", "the {r} with two helpers", True),
    ("plural-with", "the {r}s with a helper", False),
    ("alongside", "the {r} alongside the apprentices", True),
    ("coordination", "the {r} and the receptionist", False),
    ("relative-passive", "the {r}s who were on duty yesterday", False),
    ("relative-object", "the {r} whom the apprentices consulted", True),
    ("relative-plural", "the {r}s whom the apprentice consulted", False),
    ("including", "the {r}s, including the new recruit,", False),
    ("together", "the {r}, together with the apprentices,", True),
    ("assignment", "the {r} assigned to help the trainees", True),
]
TARGET = 4_000_000
OUT = Path(".local/agreement-4m.jsonl.gz")


def records():
    # Interleave time, role and construction before moving to the next action.
    combinations = product(range(len(ACTIONS)), range(len(PLACES)), range(len(TIMES)), range(len(ROLES)), FRAMES)
    for index, (action, place, time, role, frame) in enumerate(combinations):
        if index == TARGET // 2:
            break
        family, pattern, singular = frame
        # Rotate lexical choices so truncation does not omit later actions.
        head, tail = ACTIONS[(action + role + time) % len(ACTIONS)].split(" ", 1)
        plural, single = head.split("/")
        correct, wrong = (single, plural) if singular else (plural, single)
        prefix = f"{TIMES[time]}, {pattern.format(r=ROLES[role])} "
        ending = f" {tail} at the {PLACES[place]}."
        target = prefix + correct + ending
        source = dict(provider="authored", group="authored:codex:agr-bulk-" + family, license="MIT")
        for label in ("edit", "keep"):
            edit = label == "edit"
            yield dict(schema_version=1, id=f"agr-bulk-{index:07d}-{label}", category="agreement",
                       label=label, origin="synthetic", input=prefix + wrong + ending if edit else target,
                       corrected=target, edits=[dict(start=len(prefix), end=len(prefix)+len(wrong),
                                                     replacement=correct)] if edit else [], source=source)


if __name__ == "__main__":
    OUT.parent.mkdir(exist_ok=True)
    temporary = OUT.with_suffix(".partial")
    seen_shapes = set()
    count = 0
    with temporary.open("wb") as raw, gzip.GzipFile(filename="", fileobj=raw, mode="wb", compresslevel=3, mtime=0) as zipped:
        for row in records():
            shape = (row["label"], row["source"]["group"])
            if shape not in seen_shapes:
                validate_record(row)
                seen_shapes.add(shape)
            zipped.write((json.dumps(row, separators=(",", ":")) + "\n").encode())
            count += 1
    if count != TARGET:
        raise ValueError(f"Only generated {count} records")
    temporary.replace(OUT)
