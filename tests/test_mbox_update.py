import hashlib
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from companion import mbox_update
from companion.mbox import fingerprint
from companion.mbox_update import plan_mailbox_update


def message(number, body="x" * 400, status="0000"):
    return (f"From sender@example.com Mon Jan  1 00:00:00 2024\nFrom: Sender <sender@example.com>\n"
            f"To: me@example.com\nSubject: Subject {number}\nDate: Mon, 01 Jan 2024 00:00:00 +0000\n"
            f"Message-ID: <m{number}@example.com>\nX-Mozilla-Status: {status}\n\nBody {number} {body}\n\n")


class CountingHash:
    """A sha256 stand-in that counts the bytes it is given."""

    total = 0

    def __init__(self, data=b""):
        self._hash = hashlib.sha256()
        self.update(data)

    def update(self, data):
        CountingHash.total += len(data)
        self._hash.update(data)

    def hexdigest(self):
        return self._hash.hexdigest()


def sha256(data=b""):
    return CountingHash(data)


class QuickVerificationTests(unittest.TestCase):
    BLOCK = 512

    def setUp(self):
        self.directory = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.directory, ignore_errors=True)
        patches = [mock.patch.object(mbox_update, "BLOCK_SIZE", self.BLOCK),
                   mock.patch.object(mbox_update, "sha256", sha256)]
        for patch in patches:
            patch.start()
            self.addCleanup(patch.stop)
        self.path = self.directory / "INBOX"
        self.path.write_text("".join(message(number) for number in range(1, 61)))
        self.checkpoint = self.plan(None).checkpoint

    def plan(self, previous, **options):
        update = plan_mailbox_update(self.path, fingerprint(self.path.stat()), previous, **options)
        update.rows = list(update.rows)  # Consuming the rows completes the checkpoint.
        return update

    def hashed_by(self, previous, **options):
        CountingHash.total = 0
        update = self.plan(previous, **options)
        return update, CountingHash.total

    def test_appended_mail_does_not_reread_the_old_mailbox(self):
        size = self.path.stat().st_size
        self.assertGreater(size, 50 * self.BLOCK)
        with self.path.open("a") as mailbox:
            mailbox.write(message(61))
        update, hashed = self.hashed_by(self.checkpoint)
        self.assertEqual({row["subject"] for row in update.rows}, {"Subject 61"})
        self.assertLess(hashed, 10 * self.BLOCK + 2 * (self.path.stat().st_size - size))
        self.assertEqual(update.checkpoint["fingerprint"], list(fingerprint(self.path.stat())))
        # The checkpoint stays complete and agrees with a full verification.
        self.assertEqual(len(update.checkpoint["blocks"]), -(-self.path.stat().st_size // self.BLOCK))
        full, hashed_full = self.hashed_by(update.checkpoint, full_check=True)
        self.assertEqual(full.rows, [])
        self.assertGreaterEqual(hashed_full, self.path.stat().st_size)

    def test_a_timestamp_only_change_does_not_reread_the_mailbox(self):
        stat = self.path.stat()
        os.utime(self.path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000_000))
        self.assertNotEqual(fingerprint(self.path.stat()), self.checkpoint["fingerprint"])
        update, hashed = self.hashed_by(self.checkpoint)
        self.assertEqual(update.rows, [])
        self.assertFalse(update.replace)
        self.assertLessEqual(hashed, 2 * (1 + mbox_update.VERIFY_TAIL_BLOCKS) * self.BLOCK)
        self.assertEqual(update.checkpoint["fingerprint"], list(fingerprint(self.path.stat())))

    def test_marking_recent_mail_read_updates_the_checkpoint_without_new_rows(self):
        data = self.path.read_bytes()
        last = data.rindex(b"X-Mozilla-Status: 0000")
        self.path.write_bytes(data[:last] + b"X-Mozilla-Status: 0001" + data[last + len(b"X-Mozilla-Status: 0000"):])
        update, hashed = self.hashed_by(self.checkpoint)
        self.assertEqual(update.rows, [])
        self.assertEqual(update.deleted, {})
        self.assertLessEqual(hashed, 4 * (1 + mbox_update.VERIFY_TAIL_BLOCKS) * self.BLOCK)
        again, _ = self.hashed_by(update.checkpoint)
        self.assertEqual(again.rows, [])

    def test_a_full_check_reads_every_block(self):
        stat = self.path.stat()
        os.utime(self.path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 5_000_000_000))
        update, hashed = self.hashed_by(self.checkpoint, full_check=True)
        self.assertEqual(update.rows, [])
        self.assertGreaterEqual(hashed, stat.st_size)

    def test_a_changed_first_block_is_noticed_and_the_checkpoint_stays_consistent(self):
        data = bytearray(self.path.read_bytes())
        data[10:20] = b"ZZZZZZZZZZ"  # Inside the first block.
        self.path.write_bytes(bytes(data))
        update, _ = self.hashed_by(self.checkpoint)
        self.assertNotEqual(update.checkpoint["blocks"][0], self.checkpoint["blocks"][0])
        full, _ = self.hashed_by(update.checkpoint, full_check=True)
        self.assertEqual(full.rows, [])
        self.assertEqual(full.checkpoint["blocks"], update.checkpoint["blocks"])


if __name__ == "__main__":
    unittest.main()
