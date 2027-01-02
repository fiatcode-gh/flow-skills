"""Disposable repositories only. No host settings are changed."""
import importlib.util
from pathlib import Path
import shutil
import os
import subprocess
import tempfile
from unittest.mock import patch

SRC = Path(__file__).resolve().parents[1]/'codex'


def snapshot():
    return {p.relative_to(repo): p.read_bytes() if p.is_file() else None
            for p in repo.rglob('*') if '.git' not in p.parts}


def fails(action):
    before = snapshot()
    try:
        action()
    except (ValueError, OSError):
        assert snapshot() == before
        return
    raise AssertionError("expected refusal")


with tempfile.TemporaryDirectory() as tmp:
    repo = Path(tmp).resolve()/'target repo'
    subprocess.run(['git','init','-q',repo],check=True)
    dist = Path(tmp)/'dist'
    shutil.copytree(SRC,dist)
    spec = importlib.util.spec_from_file_location('installer',dist/'install.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    # Tests must never scan a developer's personal directories.
    home_patch=patch.object(Path,'home',return_value=Path(tmp)/'empty-home')
    home_patch.start()
    env_patch=patch.dict(os.environ,{'CODEX_HOME':str(Path(tmp)/'empty-config')})
    env_patch.start()
    def run(action='install'):
        return mod.manage(repo,action,'cloud')
    doc = repo/'AGENTS.md'
    doc.write_bytes(b'# Existing\r\nKeep me')
    (repo/'.codex').mkdir()
    baseline = snapshot()
    run('plan')
    assert snapshot()==baseline
    run()
    installed = snapshot()
    assert doc.read_bytes().startswith(baseline[Path('AGENTS.md')])
    assert len(list((repo/'.agents/skills').glob('*/SKILL.md')))==12
    assert len(list((repo/'.codex/agents').glob('*.toml')))==13
    assert not (repo/'.codex/hooks.json').exists()
    run()
    run('verify')
    assert snapshot()==installed
    doc.write_bytes(doc.read_bytes()+b'\nMy changes')
    role=repo/'.codex/agents/flow-planner.toml'
    saved=role.read_bytes()
    role.write_bytes(b'changed')
    for act in ('install','uninstall','verify'):
        fails(lambda:run(act))
    role.write_bytes(saved)
    source=dist/'context/flow-safety.md'
    source.write_bytes(source.read_bytes()+b'\nUpdated rule\n')
    fails(lambda:run('verify'))
    run()
    run('verify')
    run('uninstall')
    baseline[Path('AGENTS.md')]+=b'\nMy changes'
    assert snapshot()==baseline
    other=repo/'.agents/skills/alias/SKILL.md'
    other.parent.mkdir(parents=True)
    other.write_text('---\nname: "flow-design"\n---\n')
    fails(run)
    shutil.rmtree(repo/'.agents')
    role.parent.mkdir()
    role.write_bytes(b'foreign')
    fails(run)
    shutil.rmtree(role.parent)
    if hasattr(Path,'symlink_to'):
        try:
            (repo/'.agents').symlink_to(dist,target_is_directory=True)
        except OSError:
            print('skip: no symlink privilege')
        else:
            fails(run)
            (repo/'.agents').unlink()
    from unittest.mock import patch as mock_home
    personal=Path(tmp)/'personal'
    alias=personal/'.agents/skills/other/SKILL.md'
    alias.parent.mkdir(parents=True)
    alias.write_text('---\nname: flow-design\n---\n')
    with mock_home.object(Path,'home',return_value=personal):
        fails(run)
    remote=Path(os.environ['CODEX_HOME'])/'skills/remote-skills/skill-existing/SKILL.md'
    remote.parent.mkdir(parents=True)
    remote.write_text('---\nname: flow-review\n---\n')
    fails(run)
    remote.unlink()
    real=mod.put
    def broken(path,data):
        if path.name=='flow-planner.toml' and data is not None:
            raise OSError('injected write failure')
        real(path,data)
    with patch.object(mod,'put',broken):
        fails(run)
    doc.unlink()
    baseline=snapshot()
    run()
    record=repo/'.codex/flow/ownership.json'
    good=record.read_bytes()
    import json
    data=json.loads(good)
    data['dirs'].append('../outside')
    record.write_text(json.dumps(data))
    fails(lambda:run('uninstall'))
    record.write_bytes(good)
    run('uninstall')
    assert snapshot()==baseline
    home_patch.stop()
    env_patch.stop()
print('ok: reversible Codex install, conflicts, upgrade, rollback and preservation')
