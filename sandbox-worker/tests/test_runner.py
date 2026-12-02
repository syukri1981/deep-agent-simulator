from pathlib import Path
from dataclasses import replace
from tempfile import TemporaryDirectory
from threading import Event
import time
import unittest

from contract import ExecuteRequest
from runner import inspect_files, run_job


def request(command="wc", operand="data.txt"):
    return ExecuteRequest("runner-test", 1, 1, command, (operand,), ".", 1000, 16, 0, 0, ((operand, b"hello world\n"),))


class RunnerTests(unittest.TestCase):
    def test_inspects_regular_file_and_refuses_links(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "data.txt").write_bytes(b"hello world\n")
            (root / "link").symlink_to(root / "data.txt")
            self.assertEqual(inspect_files(request(), root, Event(), time.monotonic() + 1), ("succeeded", b"1 2 12  data.txt\n"))
            self.assertEqual(inspect_files(request(operand="link"), root, Event(), time.monotonic() + 1), ("failed", b""))
            self.assertEqual(inspect_files(request(), root, Event(), time.monotonic() - 1), ("timed_out", b""))

    def test_nonroot_cwd_is_created_only_inside_job_workspace(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            nested = replace(request(), cwd="nested")
            result = run_job(nested, root, Event())
            self.assertEqual(result["status"], "succeeded")
            self.assertTrue(result["workspace"]["cleanedUp"])
            self.assertEqual(list(root.iterdir()), [])

    def test_failed_and_cancelled_jobs_remove_workspace(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            cancel = Event()
            failed = run_job(request(command="unsupported"), root, cancel)
            self.assertEqual(failed["status"], "failed")
            self.assertTrue(failed["truncated"]["stderr"])
            cancel.set()
            self.assertEqual(run_job(request(), root, cancel)["status"], "cancelled")
            self.assertEqual(run_job(replace(request(), timeout_ms=0), root, Event())["status"], "timed_out")
            self.assertEqual(list(root.iterdir()), [])
