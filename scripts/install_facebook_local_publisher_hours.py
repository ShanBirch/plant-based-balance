"""Enable overnight publishing on the installed Windows Facebook publisher."""
import argparse
from pathlib import Path
import os
import tempfile


def replace_once(source, before, after, path):
    if source.count(after) == 1:
        return source
    if source.count(before) != 1:
        raise ValueError(f"Unexpected installed code in {path.name}: {before.splitlines()[0]}")
    return source.replace(before, after, 1)


def install(runtime, campaign):
    patches = {
        campaign / "community-role-guard.py": (
            ("def execute(db, args):", "def execute(db, args, *, local_publisher=False):"),
            ('if role == "publisher" and command == "begin" and not publisher_is_open(now):',
             'if role == "publisher" and command == "begin" and not local_publisher and not publisher_is_open(now):'),
            ('if role == "publisher" and command == "check" and not publisher_is_open(now):',
             'if role == "publisher" and command == "check" and not local_publisher and not publisher_is_open(now):'),
            ('    args = parser.parse_args()',
             '    parser.add_argument("--local-publisher", action="store_true")\n'
             '    args = parser.parse_args()\n'
             '    if args.local_publisher and args.role != "publisher":\n'
             '        parser.error("Local publisher mode requires the publisher role")'),
            ('{"open": publisher_is_open(time.time())}',
             '{"open": args.local_publisher or publisher_is_open(time.time())}'),
            ('execute(db, [args.command, args.role, *args.values])',
             'execute(db, [args.command, args.role, *args.values], local_publisher=args.local_publisher)'),
        ),
        runtime / "facebook_native_publisher.py": (
            ('str(self.campaign / "community-role-guard.py"), action, self.role, *values],',
             'str(self.campaign / "community-role-guard.py"), action, self.role, *values,\n'
             '             *(("--local-publisher",) if self.role == "publisher" else ())],'),
        ),
        runtime / "run_facebook_windows_review.py": (
            ('existing_tool, "community-role-guard.py", "hours", "publisher")',
             'existing_tool, "community-role-guard.py", "hours", "publisher", "--local-publisher")'),
        ),
    }
    updates = {}
    for path, edits in patches.items():
        original = path.read_text(encoding="utf-8-sig")
        source = original
        for before, after in edits:
            source = replace_once(source, before, after, path)
        compile(source, str(path), "exec")
        if source != original:
            updates[path] = source

    for path, source in updates.items():
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
            staged = Path(stream.name)
            stream.write(source)
        try:
            os.replace(staged, path)
        finally:
            staged.unlink(missing_ok=True)
    return len(updates)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("runtime", type=Path)
    parser.add_argument("campaign", type=Path)
    args = parser.parse_args()
    print(f"Updated {install(args.runtime, args.campaign)} installed files.")
