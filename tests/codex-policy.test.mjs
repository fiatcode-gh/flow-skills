import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mustPrompt,mustNotPrompt} from "./fixtures/bash-pattern-corpus.mjs";
import {publication,present,check,tree} from "../codex/runtime/policy.ts";
import {evaluate} from "../codex/hooks/pre-tool-use.ts";

const root=mkdtempSync(join(tmpdir(),"flow-codex-"));
try {
    const git=(...args)=>execFileSync("git",args,{cwd:root});
    git("init","-q");
    writeFileSync(join(root,".git/info/exclude"),"/.flow/\n");
    for (const cmd of mustPrompt) assert.ok(publication(cmd),cmd);
    for (const cmd of mustNotPrompt) assert.ok(!publication(cmd),cmd);
    const deny=(tool_name,tool_input)=>evaluate({hook_event_name:"PreToolUse",cwd:root,tool_name,tool_input})
        .hookSpecificOutput?.permissionDecision==="deny";
    for (const command of ["cat .env","gh auth token","git push","echo y >.git/config","pwd && gh pr merge 2"]) {
        assert.ok(deny("Bash",{command}),command);
    }
    assert.equal(deny("Bash",{command:"git status"}),false);
    assert.ok(deny("Bash",{}));
    assert.ok(deny("apply_patch",{command:"*** Begin Patch\n*** Update File: .git/config\n*** End Patch"}));
    const patchDenied=path=>deny("apply_patch",{command:"*** Begin Patch\n*** Update File: "+path+"\n*** End Patch"});
    // Git can report a different root from the path used by the patch tool.
    assert.ok(patchDenied("../other/.git/config"));
    assert.ok(patchDenied("..\\other\\.GiT\\config"));
    assert.equal(patchDenied("docs/.gitignore"),false);
    assert.ok(deny("mcp__filesystem__read_file",{path:".env"}));
    assert.ok(deny("mcp__github__create_pull_request",{}));
    assert.ok(deny("spawn_agent",{agent_type:"flow-implementer",message:"x",approved:true}));
    assert.ok(deny("send_input",{id:"unknown",message:"continue"}));
    assert.ok(deny("resume_agent",{id:"unknown"}));
    const run=input=>execFileSync(process.execPath,["--experimental-strip-types","codex/hooks/pre-tool-use.ts"],{input,encoding:"utf8"});
    for(const input of ['{"secret":"REDACT_ME"',JSON.stringify({tool_input:{command:"REDACT_ME"}})]){
        const out=run(input);
        assert.ok(!out.includes("REDACT_ME"));
        assert.equal(JSON.parse(out).hookSpecificOutput.permissionDecision,"deny");
    }
    const dir=join(root,".flow/plans/demo/plan-tasks");
    mkdirSync(dir,{recursive:true});
    const contract=".flow/contracts/demo.md", plan=".flow/plans/demo/PLAN.md";
    mkdirSync(join(root,".flow/contracts"));
    writeFileSync(join(root,contract),"scope");
    writeFileSync(join(root,plan),"plan\n## In-scope amendments\n");
    const task=join(dir,"01-red.md");
    writeFileSync(task,"a");
    const brief="Flow gate:\n- Scope: demo\n- Contract: "+contract+"\n- Plan: "+plan;
    const state={root,version:1,scopes:{demo:{approvals:{
        contract:present(root,"contract",contract),plan:present(root,"plan",plan)}}}};
    const dispatch=ev=>check(root,"flow-plan-executor",brief,ev);
    assert.equal(dispatch(state),undefined);
    assert.ok(dispatch({...state,root:root+"-other"}));
    assert.ok(dispatch({}));
    writeFileSync(join(root,plan),"plan\n## In-scope amendments\n- test command\n");
    assert.equal(dispatch(state),undefined);
    writeFileSync(task,"b");
    assert.match(dispatch(state),/attachments/);
    const probe=(cwd=root,artifact=plan)=>JSON.parse(execFileSync(process.execPath,["--experimental-strip-types","codex/runtime/inspect.ts",cwd,"plan",artifact],{encoding:"utf8",stdio:"pipe"}));
    assert.deepEqual(probe(),present(root,"plan",plan));
    assert.throws(()=>probe(join(root,".flow"),join(root,plan)), /Cannot verify evidence/);
    const accepted=tree(root).fingerprint;
    writeFileSync(join(root,"untracked"),"test");
    assert.notEqual(tree(root).fingerprint,accepted);
} finally {rmSync(root,{recursive:true,force:true})}
console.log("ok: Codex policy, task attachments, hooks, publication corpus and redaction");

const doctor=JSON.parse(execFileSync("uv",["run","python","codex/doctor.py","--profile","cloud"],{encoding:"utf8"}));
assert.equal(doctor.agents.length,13);
assert.equal(doctor.skills.length,12);
assert.equal(doctor.host_enforcement,"unverified");
assert.equal(doctor.profile,"cloud");
