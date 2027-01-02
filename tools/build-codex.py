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


EXTRA = {
    'flow-cor-reviewer': 'Review correctness against the requested behavior and affected callers. Apply the COR lens in flow-review. Report verified defects with location, impact, remedy and evidence.',
    'flow-sec-reviewer': 'Review defensive controls at changed trust boundaries using the SEC lens in flow-review. Report verified risks, evidence and mitigation. Redact sensitive data.',
    'flow-mechanical': 'Apply only the exact mechanical correction assigned by Main. Verify the focused proof and inspect the diff. Return BLOCKED for any judgment call or expansion of scope.',
}
WRITERS = {'flow-planner', 'flow-implementer', 'flow-plan-executor', 'flow-mechanical'}


def agents(omp, config):
    roles = json.loads((config/'roles.json').read_text())
    profile = (omp/'profiles/openai-codex/config.yml').read_text().split('\nmodelRoles:\n')[1]
    routes = {k: (model, effort) for k, model, effort in re.findall(
        r'^  (\w+): openai-codex/([\w.-]+):(low|medium|high|xhigh)$', profile, re.M)}
    sources = {p.stem: p for p in (omp/'agents').glob('*.md')}
    if set(roles) != set(sources) | EXTRA.keys() or len(roles) != 13:
        raise ValueError('unexpected role inventory')
    output = {}
    for name, route in roles.items():
        model, effort = routes[route]
        if name in EXTRA:
            body = EXTRA[name]
            description = body.split('. ')[0]+'.'
        else:
            _, header, body = sources[name].read_text().split('---', 2)
            meta = dict(line.split(': ', 1) for line in header.strip().splitlines())
            if meta['name'] != name or meta['model'] != f'"@{route}"':
                raise ValueError(f'role drift: {name}')
            tools = set(meta.get('tools', '').split(', ')) - {''}
            if tools - {'read','grep','glob','bash','lsp','ast_grep','eval'}:
                raise ValueError(f'unreviewed tools: {name}')
            description = meta['description']
            if name == 'flow-implementer':
                body = body.split('## Nested delegation')[0] + '## Uncertainty and escalation\n\n' + body.split('## Uncertainty and escalation')[1].strip()
                body = body.replace(' even when you delegate parts of it','').replace('When a child needs implementation judgment, it should ask you, not Main. ', '')
                description = 'Implement an approved semantic unit with focused verification.'
            body = body.replace('skill://flow-review/', 'flow-review/').replace('/`@task`','')
            body = body.replace('message Main through `hub`', 'return BLOCKED to Main').replace('send Main a concise `hub` message','return BLOCKED to Main')
            body = body.replace('OMP emits a soft/request-budget warning (including the 200-request warning)', 'Codex warns about remaining context')
            if FORBIDDEN.search(body):
                raise ValueError(f'untranslated role: {name}')
        brief = 'Do not delegate, publish, grant approval or expand scope. Follow the shared safety and evidence rules. '
        if name not in WRITERS:
            brief += 'Read only. Return evidence to Main for persistence. If a check needs writes, report BLOCKED. '
        if name == 'flow-planner':
            brief += 'Only write the requested private plan artifacts. '
        fields = dict(name=name, description=description, model=model, model_reasoning_effort=effort,
                      sandbox_mode='workspace-write' if name in WRITERS else 'read-only',
                      developer_instructions=brief+'\n\n'+body.strip())
        output[f'agents/{name}.toml'] = ''.join(
            f'{k} = {json.dumps(v, ensure_ascii=False)}\n' for k,v in fields.items()).encode()
    return output


def guard_helpers(omp):
    """Extract OMP's decision functions without registering or writing native approvals."""
    files = {}
    prefix = 'runtime/omp/'
    for name in ('shell-words', 'agent-name', 'tool-path'):
        path = 'lib/'+name+'.ts'
        files[prefix+path] = (omp/path).read_bytes()
    for name in ('governance', 'evidence', 'credentials'):
        path = f'extensions/flow-{name}-guard.ts'
        source = (omp/path).read_text()
        text = source.split('export default function (pi:', 1)[0]
        if text == source:
            raise ValueError('missing extension boundary: '+path)
        text = re.sub(r'^import type .*ExtensionAPI.*\n','',text,flags=re.M)
        if name == 'governance':
            # Gate evidence comes exclusively from the caller's live scope.
            text = (text[text.index('import { createHash }'):text.index('function worktreeWithScope(')] +
                    'function readState(root: string): GateState {\n'
                    '  const context = session.getStore();\n'
                    '  if (!context || context.root !== root) throw Error("unverified repository");\n'
                    '  return context.state;\n}\n' +
                    text[text.index('function resolveFlowArtifact('):text.index('// Transcript reads')] +
                    text[text.index('function writeTargets('):text.index('// OMP 18.4.5 `ast_edit`')])
            text += """
import { AsyncLocalStorage } from "node:async_hooks";
const session = new AsyncLocalStorage<{root:string, state:GateState}>();
export function checkTask(root:string, state:GateState, input:ToolInput) {
    return session.run({root,state}, () => taskGateErrors(root,input,()=>false,()=>undefined));
}
export { artifactIdentity, worktreeIdentity, rootRelativePath, parseManifest,
         writesGit, writesFlowRuntime, writeTargets, publicationTargets };
export type {GateState, GateKind};
"""
        elif name == 'credentials':
            text += 'export { fileHit, namedCredentialsFile, grepCredentialsFile, shellPrints, refusal };\n'
        else:
            text += 'export { verifierBriefErrors };\n'
        files[prefix+path] = ('// Generated from omp/'+path+'\n'+text.strip()+'\n').encode()
    profile = (omp/'profiles/openai-codex/config.yml').read_text()
    patterns = re.findall(r'^    - match: ("[^\n]+")\n      approval: prompt$',profile,re.M)
    if not patterns or len(patterns) != profile.count('approval: prompt'):
        raise ValueError('publication patterns changed shape')
    files[prefix+'patterns.ts'] = ('export const patterns = ['+',\n'.join(patterns)+'];\n').encode()
    return files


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
    role_files = agents(omp, config)
    result.update(role_files)
    result.update(guard_helpers(omp))
    manifest = dict(agents=sorted(Path(k).stem for k in role_files),version=version, port_revision=1, skills=sorted(NAMES),
                    profiles=['cloud', 'local'], enforcement='cooperative', local_hook='inactive-example', trusted_approval_channel=False)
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
    for parent in ('runtime/omp', 'agents', 'skills', 'context', 'AGENTS.md', 'manifest.json'):
        target = port/parent
        if any(p.is_symlink() for p in target.parents if p != port.parent and port in p.parents):
            raise ValueError(f'refuse symlink above {target}')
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
