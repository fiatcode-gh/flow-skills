// Inactive unless a user explicitly configures this local hook.
// This boundary has no trusted approval channel. Never read authority from tool input.
import {readFileSync} from "node:fs";
import {isAbsolute,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {credential,publication,protectedWrite,check} from "../runtime/policy.ts";
import {writeTargets} from "../runtime/omp/extensions/flow-governance-guard.ts";

function deny(reason:string) {
    return {hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",
        permissionDecisionReason:"Flow: "+reason}};
}
const invalid=()=>deny("unsupported or malformed operation");
const unavailable=()=>deny("requires verified authority unavailable to this hook");
const blocked=()=>deny("protected file or credential operation");
const string=(v:unknown):v is string=>typeof v==="string" && v.trim().length>0;

export function evaluate(event:any) {
    try {
        const {hook_event_name,tool_name:name,tool_input:input,cwd}=event;
        if(hook_event_name!=="PreToolUse" || !string(cwd) || !isAbsolute(cwd) || !string(name)
            || !input || typeof input!=="object" || Array.isArray(input)) return invalid();
        const cmd=input.command;
        if(name==="Bash" || name==="exec_command"){
            if(!string(cmd)) return invalid();
            const dir=resolve(cwd,input.workdir??input.cwd??".");
            if(credential(dir,"bash",cmd) || /(?:^|[\/\\\s])\.git(?:[\/\\]|$)/.test(dir)
               || /\.flow[\\/]runtime/.test(dir) || /\.git[\\/]/.test(cmd)) return blocked();
            if(publication(cmd)) return unavailable();
            return {};
        }
        if(name==="apply_patch"){
            if(!string(cmd)) return invalid();
            const paths=writeTargets({input:cmd});
            if(!paths.length) return invalid();
            if(protectedWrite(cwd,paths)||paths.some(p=>credential(cwd,"read",p))) return blocked();
            return {};
        }
        if(name==="spawn_agent" || name==="Agent"){
            const role=input.agent_type??input.subagent_type;
            const task=input.message??input.prompt;
            if(!string(role)||!string(task)) return invalid();
            if(check(cwd,role,task)) return unavailable();
            // No caller-controlled prompt, file or generic permission counts as approval.
            return /^(explorer|flow-(?:cor|sec|craft|ttc)-reviewer|flow-audit-(?:code-health|docs|tests))$/.test(role)
                ? {} : unavailable();
        }
        if(["send_input","resume_agent","followup_task","send_message"].includes(name)) return unavailable();
        if(/^mcp__[^_]+__(?:read|read_file|read_text_file)$/.test(name)){
            if(!string(input.path)) return invalid();
            return credential(cwd,"read",input.path)?blocked():{};
        }
        if(name.startsWith("mcp__")) return unavailable();
        return ["update_plan","wait_agent","close_agent"].includes(name)?{}:invalid();
    } catch {return invalid()}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
    let out;
    try {out=evaluate(JSON.parse(readFileSync(0,"utf8")))}
    catch {out=invalid()}
    process.stdout.write(JSON.stringify(out)+"\n");
}
