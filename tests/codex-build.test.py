"""Exercise the Codex generator in a disposable source tree."""
import json
import shutil
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]


def build(*args, ok=True):
    p = subprocess.run([sys.executable, ROOT/'tools/build-codex.py', '--root', root, *args],
                       text=True, capture_output=True)
    assert (p.returncode == 0) == ok, (p.stdout, p.stderr)
    return p.stdout + p.stderr


def snapshot():
    return {p.relative_to(port): p.read_bytes() for p in port.rglob('*') if p.is_file()}


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    for name in ['omp', 'tools/codex']:
        if (ROOT/name).exists():
            shutil.copytree(ROOT/name, root/name)
    shutil.copy(ROOT/'VERSION', root)
    port = root/'codex'
    build()
    first = snapshot()
    build()
    build('--check')
    assert first == snapshot()
    manifest = json.loads((port/'manifest.json').read_text())
    assert manifest['version'] == (root/'VERSION').read_text().strip()
    names = {p.name for p in (root/'omp/skills').iterdir() if p.is_dir()}
    assert len(names) == 12 and set(manifest['skills']) == names
    for name in names:
        path = port/'skills'/name
        data = yaml.safe_load((path/'SKILL.md').read_text().split('---', 2)[1])
        assert data['name'] == name and data['description']
        assert manifest['version'] in yaml.safe_load((path/'agents/openai.yaml').read_text())['interface']['display_name']
        if name.startswith('notes-'):
            rules = (path/'references/conventions.md').read_text()
            assert 'ifRevision' in rules and 'dryRun' in rules and 'fiat-codex' in rules
    for rel in ['flow-tdd/SKILL.md', 'ui-design/SKILL.md',
                'flow-external-session/references/planning-handoff.schema.json',
                'flow-external-session/scripts/validate-planning-handoff.py']:
        assert (port/'skills'/rel).read_bytes() == (root/'omp/skills'/rel).read_bytes()
    for rule in ['flow-safety', 'flow-evidence', 'flow-artifacts']:
        assert (port/'context'/f'{rule}.md').is_file()
        assert rule in (port/'AGENTS.md').read_text()
    (port/'AGENTS.md').unlink()
    (port/'skills/extra.txt').write_text('unexpected')
    (port/'skills/ui-design/SKILL.md').write_text('drift')
    before = snapshot()
    log = build('--check', ok=False)
    assert all(x in log for x in ['missing:', 'extra:', 'stale:']) and snapshot() == before
    (port/'skills/extra.txt').unlink()
    build()
    assert snapshot() == first
    source = root/'omp/skills/flow-design/SKILL.md'
    original = source.read_bytes()
    source.write_bytes(original + b'\nUse `flow_gate` now.\n')
    build(ok=False)
    assert snapshot() == first
    source.write_bytes(original)
    source = root/'omp/skills/ui-design/SKILL.md'
    original = source.read_bytes()
    source.write_bytes(original.replace(b'name: ui-design', b'name: unexpected'))
    build(ok=False)
    assert snapshot() == first
    source.write_bytes(original)
    rules = root/'omp/rules/flow-safety.md'
    rules.write_text(rules.read_text().replace('OMP-isolated','other isolation'))
    assert 'adaptation drift' in build(ok=False)
    assert snapshot() == first
    shutil.copy(ROOT/'omp/rules/flow-safety.md', rules)
    (root/'VERSION').write_text('invalid')
    build(ok=False)
    assert snapshot() == first

    shutil.copy(ROOT/'VERSION',root)
    roles = {p.stem: tomllib.loads(p.read_text()) for p in (port/'agents').glob('*.toml')}
    assert len(roles)==13
    for name, role in roles.items():
        assert role['name']==name
        assert role['sandbox_mode']==('workspace-write' if name in {
            'flow-planner','flow-plan-executor','flow-implementer','flow-mechanical'} else 'read-only')
        assert 'Do not delegate' in role['developer_instructions']
        assert role['model'].startswith('gpt-')
    planner = root/'omp/agents/flow-planner.md'
    planner.write_text(planner.read_text().replace('@plan','@unknown'))
    build(ok=False)
    assert snapshot()==first
    shutil.copy(ROOT/'omp/agents/flow-planner.md',planner)
    (port/'agents/flow-planner.toml').unlink()
    assert 'missing: agents/flow-planner.toml' in build('--check',ok=False)
    build()
    reviewer=root/'omp/agents/flow-acceptance-reviewer.md'
    reviewer.write_text(reviewer.read_text().replace('tools: read','tools: write, read'))
    build(ok=False)
    assert snapshot()==first
print("ok: codex skills, roles and drift")
