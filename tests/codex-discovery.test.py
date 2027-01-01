"""Probe an installed Codex CLI in an isolated home. No user account or model call."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import sys
import tempfile
from threading import Timer

DIST=Path(__file__).resolve().parents[1]/'codex'
MANIFEST=json.loads((DIST/'manifest.json').read_text())


def probe(repo, home):
    home.mkdir()
    config=home/'codex'
    config.mkdir()
    (config/'config.toml').write_text(f'[projects.{json.dumps(str(repo))}]\ntrust_level = "trusted"\n')
    env={'HOME':str(home),'CODEX_HOME':str(config),'PATH':os.environ['PATH']}
    requests=[
        ('initialize',dict(clientInfo=dict(name='flow-probe',version='1'))),
        ('initialized',{}),
        ('skills/list',dict(cwds=[str(repo)])),
        ('hooks/list',dict(cwds=[str(repo)])),
        ('config/read',dict(cwd=str(repo))),
    ]
    replies={}
    with subprocess.Popen(['codex','app-server'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL,text=True,cwd=repo,env=env) as proc:
        timer=Timer(25,proc.kill)
        timer.start()
        try:
            for i,(m,p) in enumerate(requests):
                msg=dict(method=m,params=p)
                if i!=1:
                    msg['id']=i
                print(json.dumps(msg),file=proc.stdin,flush=True)
                if i==1:
                    continue
                for line in proc.stdout:
                    reply=json.loads(line)
                    if reply.get('id')==i:
                        assert 'result' in reply,(m,reply.get('error',{}).get('code'))
                        replies[i]=reply['result']
                        break
                assert i in replies,m
        finally:
            timer.cancel()
            proc.kill()
    rows=[s for d in replies[2]['data'] for s in d['skills'] if s['name'] in MANIFEST['skills']]
    hooks=[h for d in replies[3]['data'] for h in d.get('hooks',[])]
    assert not hooks, 'unexpected active hook'
    agents=replies[4]['config'].get('agents') or {}
    print('skills',len(rows),'roles',sorted(set(agents)&set(MANIFEST['agents'])))
    if rows:
        print('roles unresolved by config/read:',len(set(MANIFEST['agents'])-set(agents)))
        r=subprocess.run(['codex','debug','prompt-input','Flow discovery check'],text=True,capture_output=True,cwd=repo,env=env,timeout=20)
        if r.returncode:
            print('prompt inspection unavailable:', 'sandbox helper failed' if 'sandbox helper failed' in r.stderr else 'CLI error')
        else:
            assert 'Flow for Codex' in r.stdout
            print('AGENTS.md found in prompt')
    return rows


if __name__=='__main__':
    if not shutil.which('codex'):
        raise SystemExit('Codex CLI unavailable')
    print(subprocess.check_output(['codex','--version'],text=True).strip())
    with tempfile.TemporaryDirectory() as d:
        base=Path(d).resolve()
        repo=base/'demo'
        subprocess.run(['git','init','-q',repo],check=True)
        assert not probe(repo,base/'before')
        env={'HOME':str(base/'empty'),'CODEX_HOME':str(base/'empty-codex'),'PATH':os.environ['PATH']}
        def install(action):
            subprocess.run([sys.executable,DIST/'install.py',action,'--target',repo,'--profile','cloud'],
                           stdout=subprocess.DEVNULL,check=True,env=env)
        install('install')
        subprocess.run([sys.executable,DIST/'doctor.py','--target',repo,'--profile','cloud'],
                       check=True,env=env,stdout=subprocess.DEVNULL)
        rows=probe(repo,base/'during')
        assert sorted(s['name'] for s in rows)==MANIFEST['skills']
        for s in rows:
            assert s['enabled'] and Path(s['path'])==repo/'.agents/skills'/s['name']/'SKILL.md'
        install('uninstall')
        assert not probe(repo,base/'after')
