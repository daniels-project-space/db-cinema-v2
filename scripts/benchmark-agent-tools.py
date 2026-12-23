#!/usr/bin/env python3
"""Compare read-only command output and execution time without printing repo data."""

import shutil
import statistics
import subprocess
import time


def measure(command: list[str], repetitions: int = 5) -> tuple[int, float]:
    samples = []
    sizes = []
    for _ in range(repetitions):
        started = time.monotonic()
        result = subprocess.run(command, capture_output=True, check=False)
        samples.append((time.monotonic() - started) * 1000)
        if result.returncode:
            raise RuntimeError(f"{command[0]} returned exit code {result.returncode}")
        sizes.append(len(result.stdout) + len(result.stderr))
    return round(statistics.median(sizes)), statistics.median(samples)


def main() -> None:
    if not shutil.which("rtk"):
        print("RTK is unavailable; no comparison was run.")
        return
    cases = (
        ("status", ["git", "status", "--short"], ["rtk", "git", "status", "--short"]),
        ("recent log", ["git", "log", "-20", "--oneline"], ["rtk", "git", "log", "-20", "--oneline"]),
    )
    for label, native, filtered in cases:
        native_bytes, native_ms = measure(native)
        filtered_bytes, filtered_ms = measure(filtered)
        print(f"{label}: native {native_bytes} bytes/{native_ms:.1f} ms; RTK {filtered_bytes} bytes/{filtered_ms:.1f} ms")
    print("Output bytes and command timing are not whole-task token or speed measurements.")


if __name__ == "__main__":
    main()
