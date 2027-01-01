// Synthetic user actions only. Never loaded by the hook or shipped with the port.
import {writeFileSync} from "node:fs";
import {join} from "node:path";
import {check,credential,present,tree} from "../codex/runtime/policy.ts";
const roles={planner:"flow-planner", executor:"flow-plan-executor", implementer:"flow-implementer",
    mechanical:"flow-mechanical",verifier:"flow-evidence-verifier",reader:"explorer"};
const verdict = reason=>({refused:Boolean(reason),reason});
export const codexAdapter={
    name:"codex",
    read:(root,path)=>verdict(credential(root,"read",path)),
    grep:(root,dir,glob)=>verdict(credential(root,"grep",glob===null?dir:dir+"/"+glob)),
    shell:(root,cmd)=>verdict(credential(root,"bash",cmd)),
    open(root) {
        writeFileSync(join(root,".git/info/exclude"),"/.flow/\n",{flag:"a"});
        const scopes=Object.create(null);
        const entry=key=>scopes[key]??={approvals:{}};
        return {
            setRoot(next){root=next},
            async approve(key,items){
                const s=entry(key);
                for(const {kind,path} of items){
                    const a=present(root,kind,path);
                    if(kind==="contract" && s.approvals.contract?.sha256!==a.sha256) s.approvals={};
                    if(kind!=="contract" || s.approvals.contract?.sha256!==a.sha256) delete s.acceptance;
                    s.approvals[kind]=a;
                }
            },
            async accept(keys){for(const key of keys) entry(key).acceptance=tree(root)},
            dispatch:(role,task)=>verdict(check(root,roles[role],task,{root,version:1,scopes})),
            recorded(key,kind){
                const s=entry(key);
                return kind==="accept"?s.acceptance?.fingerprint:s.approvals[kind]?.sha256;
            },
            status(key){
                const s=entry(key), out={};
                for(const kind of ["plan","contract","implementation"]){
                    const a=s.approvals[kind];
                    out[kind]=!a?"missing":present(root,kind,a.path).sha256===a.sha256?"current":"stale";
                }
                out.acceptance=!s.acceptance?"missing":tree(root).fingerprint===s.acceptance.fingerprint?"current":"stale";
                return out;
            }
        };
    }
};
