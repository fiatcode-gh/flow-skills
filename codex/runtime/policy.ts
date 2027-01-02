// Purely cooperative comparisons. No disk-based or tool-supplied approval import.
import {createHash} from "node:crypto";
import {existsSync, lstatSync, readdirSync, readFileSync} from "node:fs";
import {dirname, join} from "node:path";
import * as gate from "./omp/extensions/flow-governance-guard.ts";
import {verifierBriefErrors} from "./omp/extensions/flow-evidence-guard.ts";
import * as secrets from "./omp/extensions/flow-credentials-guard.ts";
import {patterns} from "./omp/patterns.ts";

export const tree = gate.worktreeIdentity;
export const protectedWrite = (root:string, paths:string[]) =>
    // Protect literal Git metadata even when Git reports a different root spelling.
    // Keep the canonical checks for symlinks and linked worktrees.
    paths.some(path => /(?:^|[\\/])\.git(?:[\\/]|$)/i.test(path)) ||
    gate.writesGit(root,{paths}) || gate.writesFlowRuntime(root,{paths});

export function credential(cwd:string, tool:string, value:string) {
    const hit = tool === "bash" ? secrets.shellPrints(value, {
        cwd, isolated:false, depth:0, vars:new Map(), generation:{runs:false,commands:[]}
    }) : secrets.fileHit(tool === "grep" ? secrets.grepCredentialsFile(cwd,value)
        : secrets.namedCredentialsFile(cwd,value));
    return hit ? secrets.refusal(tool,hit).reason : undefined;
}

const normalize = (s:string) => s.trim().replace(/\s+/gu," ");
const matchers = patterns.map(p => new RegExp("^"+normalize(p).split("*")
    .map(part=>part.replace(/[\\^$+?.()|[\]{}]/gu,"\\$&")).join(".*")+"$"));
export function publication(command:string) {
    return command.split(/[;&|\n]/).concat(command).some(s=>matchers.some(m=>m.test(normalize(s))))
        || gate.publicationTargets(command,process.cwd()).length > 0;
}

// Bind the entire task directory separately from OMP's amendment-aware plan digest.
function attachments(dir:string) {
    const hash = createHash("sha256");
    function visit(path:string) {
        const info = lstatSync(join(dir,path));
        if (info.isDirectory()) {
            for (const name of readdirSync(join(dir,path)).sort()) visit(join(path,name));
        } else if (info.isFile()) {
            const digest = createHash("sha256").update(readFileSync(join(dir,path))).digest("hex");
            hash.update(JSON.stringify([path,digest]));
        } else throw Error("unsupported task attachment");
    }
    if (existsSync(dir)) visit(".");
    return hash.digest("hex");
}

export function present(root:string, kind:gate.GateKind, path:string) {
    const file=gate.artifactIdentity(root,path,kind);
    return {path:gate.rootRelativePath(root,file.path), sha256:file.sha256,
        tasks:kind==="plan" ? attachments(join(dirname(file.path),"plan-tasks")) : undefined};
}

type Evidence = gate.GateState & {root:string};
export function check(root:string, agent:string, task:string, evidence?:Evidence) {
    try {
        if (evidence && (evidence.version!==1 || evidence.root!==root || !evidence.scopes))
            return "unverified scope";
        const input={agent:agent==="flow-mechanical"?"sonic":agent,task};
        const state:gate.GateState=evidence ?? {version:1 as const,scopes:Object.create(null)};
        const errors=gate.checkTask(root,state,input);
        const capsule=verifierBriefErrors(input);
        if (capsule.length) errors.push("Flow evidence-capsule preflight failed: "+capsule.join(", "));
        if (errors.length) return errors.join("; ");
        const manifest=gate.parseManifest(task);
        if (manifest?.scope && manifest.plan && manifest.plan.toUpperCase()!=="NONE"
            && ["flow-plan-executor","flow-implementer","flow-mechanical"].includes(agent)) {
            const plan=state.scopes[manifest.scope]?.approvals?.plan;
            if (!plan || (plan as {tasks?:string}).tasks!==present(root,"plan",manifest.plan).tasks)
                return "plan task attachments changed";
        }
        return undefined;
    } catch { return "unverified gate evidence"; }
}
