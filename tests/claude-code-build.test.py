"""Behavioral test for tools/build-claude-code.py on temporary copies of omp/, claude-code/ and tools/."""

from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def fresh_copy() -> Path:
    root = Path(tempfile.mkdtemp(prefix="claude-code-build."))
    for name in ("omp", "claude-code", "tools"):
        shutil.copytree(ROOT / name, root / name, symlinks=True)
    return root


def build(root: Path, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(root / "tools/build-claude-code.py"), *args, "--root", str(root)],
        text=True,
        capture_output=True,
        check=False,
    )


def replace_once(path: Path, old: str, new: str) -> None:
    text = path.read_text(encoding="utf-8")
    assert text.count(old) >= 1, f"{path}: fixture text {old!r} not found"
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


copies: list[Path] = []
try:
    clean = fresh_copy()
    copies.append(clean)
    result = build(clean, "--check")
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout == "", result.stdout

    edited = fresh_copy()
    copies.append(edited)
    with (edited / "omp/skills/flow-design/SKILL.md").open("a", encoding="utf-8") as fh:
        fh.write("A line the committed port does not have.\n")
    result = build(edited, "--check")
    assert result.returncode == 1, result.stdout + result.stderr
    assert "stale: skills/flow-design/SKILL.md" in result.stdout.splitlines(), result.stdout

    leaked = fresh_copy()
    copies.append(leaked)
    replace_once(leaked / "omp/skills/flow-design/SKILL.md", "# Flow design\n", "# Flow design\n\nRoute this to @smol.\n")
    result = build(leaked)
    assert result.returncode == 1, result.stdout + result.stderr
    assert any(line.startswith("forbidden: skills/flow-design/SKILL.md:") and line.endswith(": @smol") for line in result.stdout.splitlines()), result.stdout
    # A failed build writes nothing.
    assert "@smol" not in (leaked / "claude-code/skills/flow-design/SKILL.md").read_text(encoding="utf-8")

    unused = fresh_copy()
    copies.append(unused)
    replace_once(unused / "omp/skills/flow-planning/SKILL.md", "`flow-planner` (`@plan`)", "`flow-planner`")
    result = build(unused)
    assert result.returncode == 1, result.stdout + result.stderr
    assert any(line.startswith("unused rewrite") and "@plan" in line for line in result.stdout.splitlines()), result.stdout

    extra = fresh_copy()
    copies.append(extra)
    (extra / "claude-code/skills/flow-design/stray.md").write_text("stray\n", encoding="utf-8")
    result = build(extra, "--check")
    assert result.returncode == 1, result.stdout + result.stderr
    assert "extra: skills/flow-design/stray.md" in result.stdout.splitlines(), result.stdout
    # Write mode removes it again.
    assert build(extra).returncode == 0
    assert not (extra / "claude-code/skills/flow-design/stray.md").exists()
    assert build(extra, "--check").returncode == 0

    verbatim = fresh_copy()
    copies.append(verbatim)
    replace_once(verbatim / "omp/skills/flow-tdd/SKILL.md", "## Cycle", "## Cyclf")
    result = build(verbatim, "--check")
    assert result.returncode == 1, result.stdout + result.stderr
    assert "stale: skills/flow-tdd/SKILL.md" in result.stdout.splitlines(), result.stdout
finally:
    for root in copies:
        shutil.rmtree(root, ignore_errors=True)

print("ok: claude-code build")
