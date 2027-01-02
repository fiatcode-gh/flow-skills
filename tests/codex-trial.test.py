"""Exercise a real change with installed tools. No simulated user approvals."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

DIST=Path(__file__).resolve().parents[1]/'codex'


def call(*args, expected=0):
    result=subprocess.run(args,cwd=root,env=env,text=True,capture_output=True,timeout=25)
    assert result.returncode==expected,(args[0],result.returncode,result.stderr[-250:])
    return result.stdout


def proof(kind,*path):
    return json.loads(call('node','--experimental-strip-types',
                           '.codex/flow/runtime/inspect.ts',root,kind,*path))


with tempfile.TemporaryDirectory() as tmp:
    base=Path(tmp).resolve()
    root=base/'sample'
    root.mkdir()
    env=dict(os.environ, HOME=str(base/'empty'), CODEX_HOME=str(base/'codex'),
             GIT_CONFIG_NOSYSTEM='1',GIT_CONFIG_GLOBAL=os.devnull)
    for name in list(env):
        if name.startswith('GIT_') and name not in ('GIT_CONFIG_NOSYSTEM','GIT_CONFIG_GLOBAL'):
            del env[name]
    call('git','init','-q')
    call('git','config','core.autocrlf','false')
    (root/'.git/info/exclude').write_text('/.flow/\n')
    call(sys.executable,DIST/'install.py','install','--profile','local','--target',root)
    doc=(root/'AGENTS.md').read_text()
    assert all(str(p.relative_to(root).as_posix()) in doc for p in (root/'.codex/flow/context').glob('*.md'))
    assert '.codex/flow/runtime/inspect.ts' in doc
    module=root/'labels.py'
    module.write_text('def label(count):\n    return f"{count} items"\n')
    call('git','add','-A')
    call('git','-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','baseline')
    contract=root/'.flow/contracts/demo.md'
    plan=root/'.flow/plans/demo/PLAN.md'
    for p in (contract,plan):
        p.parent.mkdir(parents=True)
    contract.write_text('Use singular for one.')
    plan.write_text('Adjust label in labels.py.')
    first=proof('contract',contract)
    first_plan=proof('plan',plan)
    plan.write_text('Change a locked decision.')
    assert proof('plan',plan)!=first_plan
    plan.write_text('Adjust label in labels.py.')
    assert proof('plan',plan)==first_plan
    contract.write_text('Changed scope.')
    assert proof('contract',contract)!=first
    contract.write_text('Use singular for one.')
    assert proof('contract',contract)==first
    test=root/'test_labels.py'
    test.write_text('from labels import label\nassert label(1) == "1 item", "singular"\nassert label(0) == "0 items"\nassert label(2) == "2 items"\n')
    red=subprocess.run([sys.executable,'-B',test],cwd=root,env=env,text=True,capture_output=True)
    assert red.returncode==1 and 'AssertionError: singular' in red.stderr
    print('RED: singular form fails as expected')
    module.write_text('def label(count):\n    return "1 item" if count == 1 else f"{count} items"\n')
    call(sys.executable,'-B',test)
    print('GREEN: zero, one and plural forms pass')
    snapshot=proof('tree')
    call('git','add','-A')
    call('git','-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fix: singular label')
    assert proof('tree')['fingerprint']==snapshot['fingerprint']
    (root/'new.txt').write_text('later change')
    assert proof('tree')['fingerprint']!=snapshot['fingerprint']
    assert not call('git','ls-files','.flow')
    validator=root/'.agents/skills/flow-external-session/scripts/validate-planning-handoff.py'
    bundle=root/'.flow/handoffs/demo'
    bundle.mkdir(parents=True)
    (bundle/'HANDOFF.md').write_text('Check singular and plural labels.')
    data=dict(flow_handoff=2,source='codex',repository='fixture/sample',observed_ref=call('git','rev-parse','HEAD').strip(),
              design_status='settled',implementation_strategy='settled',authorization='not-carried',artifacts=['HANDOFF.md'])
    for changes in [{},{'authorization':'approved'},{'artifacts':['HANDOFF.md','missing.md']}]:
        (bundle/'FLOW-HANDOFF.json').write_text(json.dumps(data|changes))
        call(sys.executable,validator,bundle,expected=2 if changes else 0)
    print('ok: installed evidence, tree invalidation and handoff v2')
