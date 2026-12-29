"""Approve the CLI's actual migration prompt only for the requested list."""

import errno
import os
import pty
import re
import select
import subprocess
import sys
import time

MIGRATION = re.compile(r"[0-9]{3,14}_[a-zA-Z0-9_-]+\.sql")
ANSI = re.compile(rb"\x1b\[[0-?]*[ -/]*[@-~]")
PROMPT = "Do you want to push these migrations to the remote database?"


def expected_migrations():
    names = [name.strip() for name in os.environ.get("EXPECTED_MIGRATIONS", "").split(",")]
    names = [name if name.endswith(".sql") else name + ".sql" for name in names]
    if not all(MIGRATION.fullmatch(name) for name in names) or len(names) != len(set(names)):
        sys.exit("Give the exact expected migration filenames in order, separated by commas.")
    return names


def apply(expected):
    environment = os.environ.copy()
    environment.pop("CI", None)
    environment["TERM"] = "xterm-256color"
    master, terminal = pty.openpty()
    process = subprocess.Popen(
        ["supabase", "db", "push", "--linked", "--agent", "no", "--output-format", "text"],
        stdin=terminal, stdout=terminal, stderr=terminal, env=environment,
    )
    os.close(terminal)
    pending = b""
    approved = False
    deadline = time.monotonic() + 120
    try:
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not select.select([master], [], [], remaining)[0]:
                sys.exit("Supabase CLI timed out.")
            try:
                chunk = os.read(master, 8192)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break  # Linux PTY closes with EIO when the CLI exits.
            if not chunk:
                break
            sys.stdout.buffer.write(chunk)
            sys.stdout.buffer.flush()
            if approved:
                continue
            pending += chunk
            output = ANSI.sub(b"", pending).decode(errors="replace")
            if PROMPT not in output:
                continue
            prompt = output.split(PROMPT, 1)[1]
            if not re.search(r"\bYes\s*/[^\r\n]*\bNo\b", prompt):
                continue
            announced = MIGRATION.findall(prompt.split("Yes", 1)[0])
            bullet_count = prompt.split("Yes", 1)[0].count("•")
            if announced != expected or bullet_count != len(expected):
                sys.exit(f"Migration list mismatch. Expected {expected}; CLI announced {announced}.")
            os.write(master, b"\r")
            approved = True
            deadline = time.monotonic() + 600
        exit_code = process.wait()
        if exit_code:
            sys.exit(exit_code)
        if not approved:
            sys.exit("The CLI did not announce the requested migrations. Nothing was approved.")
    finally:
        os.close(master)
        if process.poll() is None:
            process.kill()
            process.wait()


if __name__ == "__main__":
    apply(expected_migrations())
