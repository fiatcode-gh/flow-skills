// Print current evidence only. This command cannot grant/restore authority.
import {realpathSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {present,tree} from "./policy.ts";

try {
    const [dir,kind,path,...extra]=process.argv.slice(2);
    // Windows temp paths can use 8.3 aliases while Git returns long names.
    const root=realpathSync.native(dir);
    const top=execFileSync("git",["rev-parse","--show-toplevel"],{
        cwd:root,encoding:"utf8",stdio:["ignore","pipe","pipe"]
    }).trim();
    if(realpathSync.native(top)!==root || extra.length) throw Error();
    if(kind==="tree" && !path) console.log(JSON.stringify(tree(root)));
    else if(path && (kind==="contract" || kind==="plan" || kind==="implementation"))
        console.log(JSON.stringify(present(root,kind,path)));
    else throw Error();
} catch {
    console.error("Cannot verify evidence. Expected ROOT tree or ROOT contract|plan|implementation ARTIFACT.");
    process.exitCode=1;
}
