"""Read verified compressed partitions without copying earlier snapshots."""
from contextlib import contextmanager, ExitStack
import gzip
from hashlib import sha256
from itertools import chain


def parts(path):
    if path.parent.parent.name == "public":
        yield path.parents[2] / "legal/combined/sentences.tsv.gz"
    yield path


def checksum(path):
    digest = sha256()
    for part in parts(path):
        with part.open("rb") as source:
            for block in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(block)
    return digest.hexdigest()


@contextmanager
def read_rows(path):
    with ExitStack() as stack:
        yield chain.from_iterable(stack.enter_context(gzip.open(part, "rt")) for part in parts(path))
