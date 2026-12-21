"""Read-only diff checks for review preparation; filenames are untrusted data."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import sys


def nearby(repo, name):
    """Exact local conventions only. A missing match requires manual expansion."""
    path = Path(name)
    stem, suffix = path.stem, path.suffix
    if suffix == ".py":
        files = [path.name] if stem.startswith("test_") or stem.endswith("_test") else [
            f"test_{stem}.py", f"{stem}_test.py"]
    elif suffix == ".go":
        files = [path.name] if stem.endswith("_test") else [f"{stem}_test.go"]
    elif suffix in (".js", ".jsx", ".ts", ".tsx"):
        files = [path.name] if stem.endswith((".test", ".spec")) else [
            f"{stem}.{kind}.{ext}" for kind in ("spec", "test") for ext in ("js", "jsx", "ts", "tsx")]
    else:
        return []
    return sorted(candidate.as_posix() for candidate in (path.with_name(f) for f in files)
                  if (repo / candidate).is_file() and not (repo / candidate).is_symlink())


def inspect(repo, base="HEAD", paths=()):
    if not base or base.startswith("-"):
        raise ValueError

    def git(*args, check=True):
        return subprocess.run(["git", "--no-optional-locks", "--literal-pathspecs", *args],
                              cwd=repo, check=check, stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL, timeout=30)

    def names(*args):
        raw = git(*args, "-z", "--", *paths).stdout
        return [name.decode("utf-8") for name in raw.split(b"\0") if name]

    revision = git("rev-parse", "--verify", base + "^{commit}").stdout.decode("ascii").strip()
    diff = ("diff", "--no-ext-diff", "--no-textconv", "--no-renames")
    with ThreadPoolExecutor(max_workers=2) as pool:
        tracked = pool.submit(names, *diff, "--name-only", revision)
        others = pool.submit(names, "ls-files", "--others", "--exclude-standard")
        result = git(*diff, "--check", revision, "--", *paths, check=False)
        changed, untracked = tracked.result(), others.result()
    if result.returncode not in (0, 2):
        raise ValueError
    matches = {name: nearby(repo, name) for name in changed + untracked}
    return dict(changed=changed, untracked=untracked,
                candidates={name: tests for name, tests in matches.items() if tests},
                unmapped=[name for name, tests in matches.items() if not tests],
                diff_check="findings" if result.returncode else "clean")


def main(args):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    parser.add_argument("--base", default="HEAD")
    split = args.index("--") if "--" in args else len(args)
    opts = parser.parse_args(args[:split])
    try:
        print(json.dumps(inspect(opts.repo, opts.base, args[split + 1:])))
    except (OSError, subprocess.SubprocessError, ValueError):
        print("preflight unavailable", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
