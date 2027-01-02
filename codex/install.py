"""Manage project-local Flow files without changing personal settings or enabling hooks."""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import tomllib

DIST = Path(__file__).resolve().parent
RECORD = '.codex/flow/ownership.json'
BEGIN = b'<!-- flow-codex:begin -->'
END = b'<!-- flow-codex:end -->'


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def digest(data):
    return sha256(data).hexdigest()


def safe(root, key):
    p = root
    for part in key.split('/'):
        require(part not in ('', '.', '..') and not set(part) & set('\\:'), 'unsafe path')
        p = p / part
        require(not p.is_symlink() and not getattr(p,'is_junction',lambda:False)(),
                f'link in managed path: {key}')
    return p


def read(path):
    if not path.exists():
        return None
    require(path.is_file() and path.stat().st_nlink == 1, f'not a regular single file: {path}')
    return path.read_bytes()


def put(path, data):
    if data is None:
        path.unlink()
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(data)
            f.close()
            if path.exists():
                temp.chmod(stat.S_IMODE(path.stat().st_mode))
            os.replace(temp,path)
        finally:
            temp.unlink(missing_ok=True)


def package():
    files = {'.codex/flow/manifest.json': (DIST/'manifest.json').read_bytes()}
    for source, dest in [('skills','.agents/skills'), ('agents','.codex/agents'),
                         ('runtime','.codex/flow/runtime'), ('context','.codex/flow/context')]:
        folder = safe(DIST,source)
        require(folder.is_dir(),f'missing {source}')
        for p in sorted(folder.rglob('*')):
            require(not p.is_symlink(),f'source link: {p}')
            if p.is_file():
                files[dest+'/'+p.relative_to(folder).as_posix()] = read(p)
    info = json.loads(files['.codex/flow/manifest.json'])
    for name in info['skills']:
        require(f'.agents/skills/{name}/SKILL.md' in files, f'missing {name}')
    for name in info['agents']:
        require(f'.codex/agents/{name}.toml' in files, f'missing {name}')
    body = (DIST/'AGENTS.md').read_bytes().replace(b'the adjacent context/',b'.codex/flow/context/')
    body = body.replace(b' context/', b' .codex/flow/context/').replace(
        b'runtime/inspect.ts',b'.codex/flow/runtime/inspect.ts').replace(
        b'from this distribution',b'from the project root')
    return files,info,body


def collisions(root,info,owned,personal=False):
    config = Path(os.environ.get('CODEX_HOME',root/'.codex')) if personal else root/'.codex'
    roots = [(safe(root,'.agents/skills'),'SKILL.md',info['skills']),
             (safe(config,'agents'),'*.toml',info['agents'])]
    if personal:
        roots.append((safe(config,'skills/remote-skills'),'skill-*/SKILL.md',info['skills']))
    for base,pattern,names in roots:
        if not base.exists():
            continue
        candidates = base.glob(pattern) if pattern.startswith('skill-') else base.rglob('*')
        for p in candidates:
            require(not p.is_symlink(), f'link in discovery path: {p}')
            if not p.match(pattern) or (not personal and p.relative_to(root).as_posix() in owned):
                continue
            if p.suffix=='.toml':
                name = tomllib.loads(p.read_text(encoding='utf8')).get('name',p.stem)
            else:
                header = p.read_text(encoding='utf8').split('---',2)
                match = re.search(r"""(?m)^name:\s*['"]?([\w-]+)""",header[1] if len(header)==3 else '')
                require(match, f'cannot identify skill: {p}')
                name = match[1]
            require(isinstance(name,str) and name.casefold() not in names, f'duplicate name: {name}')


def manage(target, action, profile):
    require(action in ('install','plan','verify','uninstall') and profile in ('cloud','local'),
            'invalid operation')
    require(not any(p.is_symlink() for p in (target,*target.absolute().parents)), 'target is a link')
    root = target.resolve(strict=True)
    top = subprocess.check_output(['git','rev-parse','--show-toplevel'],cwd=root,text=True).strip()
    require(root==Path(top).resolve() and root != DIST.parent,'choose another repository root')
    files,info,body = package()
    record = read(safe(root, RECORD))
    old = json.loads(record) if record is not None else {}
    if record is not None:
        require(old['format']==1 and old['profile']==profile,'unsupported record or profile')
    owned = old.get('files',{})
    require(isinstance(owned,dict) and set(owned)<=files.keys(),'unexpected ownership entries, use previous installer first')
    remove = action=='uninstall'
    if remove or action=='verify':
        require(record is not None,'Flow is not installed')
    if not remove:
        safe(root,'.codex')
        collisions(root,info,owned)
        if root != Path.home():
            collisions(Path.home(),info,{},personal=True)
        require(not (root/'AGENTS.override.md').exists(),'AGENTS.override.md shadows project instructions')
    before,after = {},{}
    for key,content in files.items():
        current = read(safe(root,key))
        if key in owned:
            require(current is not None and digest(current)==owned[key],f'local drift: {key}')
        else:
            require(current is None,f'unmanaged collision: {key}')
        before[key] = current
        after[key] = None if remove else content
    doc = read(safe(root,'AGENTS.md'))
    text = doc or b''
    prefix,suffix = text,b''
    existed = doc is not None
    if old:
        require(type(old['padding']) is int and old['padding'] in (0,2)
                and type(old['existed']) is bool,'invalid marker metadata')
        require(text.count(BEGIN)==text.count(END)==1,'damaged instruction markers')
        i,j = text.index(BEGIN)-old['padding'],text.index(END)+len(END)
        require(0<=i<j and text[i:].startswith(b'\n'*old['padding']+BEGIN) and digest(text[i:j])==old['block'],'instruction drift')
        prefix,suffix,existed = text[:i],text[j:],old['existed']
    else:
        require(BEGIN not in text and END not in text,'unmanaged instruction markers')
    pad = b'\n\n' if prefix else b''
    block = pad+BEGIN+b'\n'+body.rstrip()+b'\n'+END
    before.update({'AGENTS.md':doc,RECORD:record})
    after['AGENTS.md'] = prefix+(b'' if remove else block)+suffix
    if remove and not existed and not after['AGENTS.md']:
        after['AGENTS.md']=None
    parents = {p for k in after for p in (root/k).parents if root in p.parents}
    created = {p for p in parents if not p.exists()}
    prior = {safe(root,k) for k in old.get('dirs',[])}
    require(prior<=parents,'invalid directory ownership')
    state = dict(format=1, profile=profile,version=info['version'],existed=existed,
                 block=digest(block),padding=len(pad),files={k:digest(v) for k,v in files.items()},
                 dirs=sorted(p.relative_to(root).as_posix() for p in prior|created))
    after[RECORD] = None if remove else (json.dumps(state,sort_keys=True,indent=2)+'\n').encode()
    changes = [k for k in after if after[k]!=before[k]]
    if action=='verify':
        require(not changes,'installed version differs from distribution')
    if action in ('verify','plan'):
        return changes
    done, made = [],[]
    try:
        for p in sorted(created,key=lambda p:len(p.parts)):
            p.mkdir()
            made.append(p)
        for k in changes:
            path = safe(root,k)
            require(read(path)==before[k],f'concurrent change: {k}')
            put(path,after[k])
            done.append(k)
    except (Exception,KeyboardInterrupt):
        for k in reversed(done):
            path = safe(root,k)
            if read(path)==after[k]:
                put(path,before[k])
        cleanup(made)
        raise
    if remove:
        cleanup(prior)
    return changes


def cleanup(paths):
    for path in sorted(paths,key=lambda p:-len(p.parts)):
        try:
            path.rmdir()
        except OSError:
            pass  # Never remove files added by someone else.


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('action',choices=['plan','install','verify','uninstall'])
    cli.add_argument('--target',type=Path,required=True)
    cli.add_argument('--profile',choices=['local','cloud'],required=True)
    args=cli.parse_args()
    try:
        print(json.dumps(dict(action=args.action,changes=manage(args.target,args.action,args.profile))))
    except (ValueError,TypeError,KeyError,OSError,subprocess.CalledProcessError) as e:
        raise SystemExit(f'Flow installation stopped: {e}')
