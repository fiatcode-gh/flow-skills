#!/usr/bin/env python3
"""Generate the Codex distribution from OMP without modifying personal skills."""
import argparse
import json
from pathlib import Path
import re
import sys

NAMES = frozenset("""
flow-design flow-planning flow-execution flow-tdd flow-debugging flow-review
flow-integrating flow-external-session ui-design notes-worklog notes-memory notes-maintenance
""".split())
RULES = ('flow-safety', 'flow-evidence', 'flow-artifacts')
COPIES = {
    'skills/ui-design/SKILL.md', 'skills/flow-tdd/SKILL.md',
    'skills/flow-external-session/scripts/validate-planning-handoff.py',
    'skills/flow-external-session/references/planning-handoff.schema.json',
}
FORBIDDEN = re.compile(r'\bflow_gate\b|mcp__silverbullet_|rule://silverbullet|\x60hub(?: wait| jobs)?\x60|\x60sonic\x60|\x60@(?:slow|task|execute|smol|plan)\x60')


def render(path, data, changes):
    if path in COPIES:
        if changes:
            raise ValueError(f'verbatim file cannot be adapted: {path}')
        return data
    text = data.decode()
    cursor = 0
    result = []
    for change in changes:
        before = change['before']
        start = text.find(before, cursor)
        if start < 0 or text.count(before) != 1:
            raise ValueError(f'adaptation drift: {path}: {before[:55]!r}')
        result.extend([text[cursor:start], change['after']])
        cursor = start + len(before)
    text = ''.join(result) + text[cursor:]
    if match := FORBIDDEN.search(text):
        raise ValueError(f'untranslated mechanic: {path}: {match[0]}')
    return (text.rstrip('\n') + '\n').encode()


def build(root):
    omp = root/'omp'
    config = root/'tools/codex'
    changes = json.loads((config/'adaptations.json').read_text())
    shared = changes.pop('shared-notes')
    for name in NAMES:
        if name.startswith('notes-'):
            changes[f'skills/{name}/references/conventions.md'] = shared
    version = (root/'VERSION').read_text().strip()
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('expected a numeric release VERSION')
    actual = {p.parent.name for p in (omp/'skills').glob('*/SKILL.md')}
    if actual != NAMES:
        raise ValueError(f'unexpected skill set: {sorted(actual ^ NAMES)}')
    result = {'AGENTS.md': (config/'instructions.md').read_bytes()}
    for rule in RULES:
        key = f'rules/{rule}.md'
        body = render(key, (omp/key).read_bytes(), changes.pop(key, []))
        result[f'context/{rule}.md'] = body.split(b'\n---\n', 1)[1].lstrip()
    for name in sorted(NAMES):
        prefix = f'skills/{name}'
        for src in sorted((omp/prefix).rglob('*')):
            if src.is_symlink():
                raise ValueError(f'unexpected symlink: {src}')
            if not src.is_file():
                continue
            key = src.relative_to(omp).as_posix()
            result[key] = render(key, src.read_bytes(), changes.pop(key, []))
        header = result[prefix+'/SKILL.md'].decode().split('---', 2)
        if (len(header) != 3 or header[0] or f'name: {name}' not in header[1].splitlines()
                or not re.search(r'^description: [^\s]', header[1], re.M)):
            raise ValueError(f'invalid skill metadata: {name}')
        title = name.replace('-', ' ').title().replace('Tdd', 'TDD').replace('Ui ', 'UI ')
        result[prefix+'/agents/openai.yaml'] = (
            f'interface:\n  display_name: "{title} v{version} · Codex r1"\n'
            'policy:\n  allow_implicit_invocation: true\n').encode()
    if changes or COPIES - result.keys():
        raise ValueError(f'unmatched inputs: {sorted(set(changes) | (COPIES-result.keys()))}')
    manifest = dict(version=version, port_revision=1, skills=sorted(NAMES),
                    profiles=['cloud', 'local'], enforcement='cooperative')
    result['manifest.json'] = (json.dumps(manifest, indent=2)+'\n').encode()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()
    port = args.root/'codex'
    files = build(args.root)
    if port.is_symlink():
        raise ValueError('refuse symlinked codex directory')
    existing = set()
    for parent in ('skills', 'context', 'AGENTS.md', 'manifest.json'):
        target = port/parent
        for p in [target, *target.rglob('*')]:
            if p.is_symlink():
                raise ValueError(f'refuse symlink: {p}')
            if p.is_file():
                existing.add(p.relative_to(port).as_posix())
    errors = []
    for key in sorted(existing - files.keys()):
        errors.append(f'extra: {key}')
    for key, data in files.items():
        if key not in existing:
            errors.append(f'missing: {key}')
        elif (port/key).read_bytes() != data:
            errors.append(f'stale: {key}')
    if args.check or existing - files.keys():
        for line in errors:
            print(line, file=sys.stderr)
        return int(bool(errors))
    for key, data in files.items():
        path = port/key
        if key in existing and path.read_bytes() == data:
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, IndexError) as exc:
        sys.exit(f'codex build: {exc}')
