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

    # The guard's OMP code is generated too: a changed source makes its copy stale, a stray file is extra.
    guard = fresh_copy()
    copies.append(guard)
    with (guard / "omp/lib/shell-words.ts").open("a", encoding="utf-8") as fh:
        fh.write("// A line the committed port does not have.\n")
    (guard / "claude-code/hooks/guard/omp/stray.ts").write_text("export {};\n", encoding="utf-8")
    result = build(guard, "--check")
    assert result.returncode == 1, result.stdout + result.stderr
    lines = result.stdout.splitlines()
    assert "stale: hooks/guard/omp/shell-words.ts" in lines, result.stdout
    assert "extra: hooks/guard/omp/stray.ts" in lines, result.stdout

    # An extracted region fails the build when its markers or its fixed header no longer fit the source.
    CREDENTIALS = "omp/extensions/flow-credentials-guard.ts"
    LAST_IMPORT = 'import { expandToolPath, nonFileUrlPath } from "../lib/tool-path.ts";\n'
    for old, new, message in [
        ("export default function (pi", "function register(pi", "`export default function` not found"),
        (LAST_IMPORT, LAST_IMPORT + 'import { stat } from "node:fs";\n', "imports stat, which the fixed header does not"),
        ("nonFileUrlPath(candidate) ?? ", "", "nonFileUrlPath is not used by the extracted body"),
    ]:
        broken = fresh_copy()
        copies.append(broken)
        replace_once(broken / CREDENTIALS, old, new)
        result = build(broken)
        assert result.returncode == 1, result.stdout + result.stderr
        assert result.stdout == f"{CREDENTIALS}: {message}\n", result.stdout

    # The governance and evidence regions are named declarations: each listed name must be declared exactly once.
    GOVERNANCE = "omp/extensions/flow-governance-guard.ts"
    # A multi-line declaration keeps its column-0 closer (`};`), and what follows it is not swallowed.
    shaped = fresh_copy()
    copies.append(shaped)
    replace_once(
        shaped / GOVERNANCE,
        "type ApprovalRecord = {\n",
        "type ApprovalRecord = {\n\tnested: {\n\t\tdepth: number;\n\t};\n",
    )
    result = build(shaped)
    assert result.returncode == 0, result.stdout + result.stderr
    generated = (shaped / "claude-code/hooks/guard/omp/governance.ts").read_text(encoding="utf-8")
    assert (
        "type ApprovalRecord = {\n\tnested: {\n\t\tdepth: number;\n\t};\n\tpath: string;\n\tsha256: string;\n\tapprovedAt: string;\n};\n\ntype AcceptanceRecord"
        in generated
    ), generated[:1200]
    for old, new, message in [
        ("function hasRuntimeSegment(", "function hasRuntimeSegments(", "hasRuntimeSegment not found"),
        ('const PLANNER = "flow-planner";\n', 'const PLANNER = "flow-planner";\nconst PLANNER = "flow-planner";\n', "PLANNER declared 2 times"),
    ]:
        broken = fresh_copy()
        copies.append(broken)
        replace_once(broken / GOVERNANCE, old, new)
        result = build(broken)
        assert result.returncode == 1, result.stdout + result.stderr
        assert result.stdout == f"{GOVERNANCE}: {message}\n", result.stdout
finally:
    for root in copies:
        shutil.rmtree(root, ignore_errors=True)

print("ok: claude-code build")
