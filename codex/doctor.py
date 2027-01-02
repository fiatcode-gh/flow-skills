"""Inspect a staged distribution without contacting a host or changing configuration."""
import argparse
import json
from pathlib import Path
import tomllib


def inspect(root, profile):
    manifest = json.loads((root/'manifest.json').read_text())
    agents = sorted(p.stem for p in (root/'agents').glob('*.toml'))
    skills = sorted(p.parent.name for p in (root/'skills').glob('*/SKILL.md'))
    errors = []
    for name, actual in [('agents', agents), ('skills', skills)]:
        if actual != manifest[name]:
            errors.append(f'{name} inventory differs from manifest')
    for name in agents:
        with (root/'agents'/f'{name}.toml').open('rb') as file:
            data = tomllib.load(file)
        if data.get('name') != name or not data.get('developer_instructions'):
            errors.append(f'invalid role: {name}')
    for path in ['AGENTS.md', 'context/flow-safety.md', 'context/flow-evidence.md',
                 'context/flow-artifacts.md', 'runtime/policy.ts', 'runtime/inspect.ts', 'hooks/pre-tool-use.ts',
                 'runtime/omp/patterns.ts', 'hooks/hooks.example.json']:
        if not (root/path).is_file():
            errors.append(f'missing: {path}')
    return dict(version=manifest['version'], profile=profile, agents=agents, skills=skills,
                evidence='package inventory only', host_enforcement='unverified',
                trusted_approval_channel=False, hook_example=profile=='local', errors=errors)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile', choices=['cloud','local'], required=True)
    parser.add_argument('--target', type=Path, help='Verify the installed files against this distribution')
    args = parser.parse_args()
    try:
        report = inspect(Path(__file__).resolve().parent, args.profile)
        if args.target:
            import sys
            sys.dont_write_bytecode = True
            from install import manage
            manage(args.target, 'verify', args.profile)
            report['evidence'] = 'installed file hashes and instruction block verified'
            report['role_discovery'] = 'unverified'
            report['skill_discovery'] = 'unverified'
    except (ValueError, OSError, KeyError, TypeError):
        raise SystemExit('Codex inventory unreadable or malformed')
    print(json.dumps(report, indent=2))
    raise SystemExit(int(bool(report['errors'])))
