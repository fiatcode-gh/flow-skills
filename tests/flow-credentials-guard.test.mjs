// Behavioral tests for the Flow credentials guard, driven through its registered tool_call handler.
// Dependency-free: Node native TypeScript stripping loads the extension directly.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import guardExtension from "../omp/extensions/flow-credentials-guard.ts";

let toolCall;
guardExtension({
	on(event, handler) {
		if (event === "tool_call") toolCall = handler;
	},
});

assert.equal(typeof toolCall, "function", "guard must register a tool_call handler");

const CWD = "/work/app";
const call = (toolName, input, { cwd = CWD, hasUI = true } = {}) => toolCall({ toolName, input }, { cwd, hasUI });

async function refused(toolName, input, options) {
	const result = await call(toolName, input, options);
	assert.equal(result?.block, true, `${toolName} ${JSON.stringify(input)} must be refused`);
	assert.equal(typeof result.reason, "string");
	return result;
}

async function allowed(toolName, input, options) {
	const result = await call(toolName, input, options);
	assert.equal(result, undefined, `${toolName} ${JSON.stringify(input)} must be allowed, got ${JSON.stringify(result)}`);
}

// The read tool.
for (const path of [
	".env",
	".env.local:1-20",
	"./config/../.env",
	"~/.config/opencode/service.json",
	"mcp.json:raw",
	"sandbox-credentials.md",
	"ssh://host/srv/app/.env",
	":./.env",
	"~/.aws/credentials",
	"keys/id_rsa",
	"certs/server.p12",
	".mcp.json",
	"proj/.mcp.json:1-5",
]) {
	await refused("read", { path });
}

for (const path of [
	".env.example",
	".env.sample",
	"omp/mcp.example.json",
	"service.json",
	"src/auth/credentials.ts",
	"CredentialsForm.tsx",
	"id_rsa.pub",
	"certs/fullchain.pem",
	"certs/server.pub.pem",
	"README.md",
	"app.env",
	".npmrc",
	".mcp.example.json",
	"backup/.env.example:1-46",
	"backup/.env.example:15",
]) {
	await allowed("read", { path });
}

// The prefix must not itself name a credentials file: a directory called `…credentials…` counts as one.
const scratch = mkdtempSync(join(tmpdir(), "flow-guard-fixture-"));
try {
	writeFileSync(join(scratch, ".env"), "TOKEN=fixture\n");
	symlinkSync(".env", join(scratch, "notes.txt"));
	await refused("read", { path: "notes.txt" }, { cwd: scratch });
	await refused("read", { path: "notes.txt:1-5" }, { cwd: scratch });
	await allowed("read", { path: scratch });
	await allowed("read", { path: "." }, { cwd: scratch });
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

// The grep tool.
for (const path of [".env", "src;.env.production", "**/*credentials*.json", "!docs;.env*", "**/.mcp.json"]) {
	await refused("grep", { pattern: "TOKEN", path });
}
await allowed("grep", { pattern: "\\.env", path: "docs" });
await allowed("grep", { pattern: "TOKEN", path: "src/**/*.ts" });
await allowed("grep", { pattern: "TOKEN", path: "src;!.env" });
await allowed("grep", { pattern: "TOKEN" });

// bash.
const bashRefused = [
	"cat .env",
	"cat ~/.config/opencode/service.json",
	"sed -n 1,15p sandbox-credentials.md | grep -i -E 'password|token|secret'",
	`sed -E 's/(key"?: *")[^"]+/\\1***/' ~/.omp/profiles/anthropic/agent/mcp.json`,
	"cd /tmp && head -3 /work/app/.env.local",
	"jq . < mcp.json",
	"x=$(< .env)",
	'bash -c "cat .env"',
	"ssh host 'cat /srv/app/.env'",
	`python3 -c "print(open('.env').read())"`,
	"export $(grep -v '^#' .env | xargs)",
	"grep API_KEY .env.local",
	"set -a; . ./.env; set +a",
	"source .env",
	"source .env >/dev/null 2>&1",
	"git diff -- .env",
	"git show HEAD:.env",
	"diff .env.example .env",
	"docker compose exec app cat .env",
	"cat ~/.aws/credentials",
	"cat ~/.ssh/id_ed25519",
	"cat certs/server.key",
	"cat $HOME/.env",
	"cat ${HOME}/.env",
	"echo start\ncat .env",
	// A separator inside quotes does not end the statement; the reader word stays in view.
	"grep -E 'PASSWORD|TOKEN' .env",
	'grep -iE "api|key" .env.local',
	"grep 'A\\|B' .env",
	"sed -n '1,5p;6q' .env",
	"sed 's/;.*//' .env",
	"awk -F= '/KEY|SECRET/ {print $1}' .env",
	"sort -t '|' .env",
	'sed -n "1,5p;6q" .env',
	"jq '.mcpServers | keys' ~/.omp/profiles/anthropic/agent/mcp.json",
	// A reader given by its path.
	"/bin/cat .env",
	"/usr/bin/head -3 .env.local",
	"/usr/bin/grep KEY .env",
	"cat .mcp.json",
	// A line continuation does not end the statement.
	"cat \\\n .env",
	// A nested command and a `$` in the quoted pattern stay refused.
	'bash -c "cd /x; cat .env"',
	`bash -c "grep '$(cat .env)' x"`,
	'grep "$(cat .env)" x',
	"grep '$(cat .env)' x",
	// Still printed: each shows file content, or greps a credentials file (quiet and counting greps included; flow-safety).
	// Sources: 01a21a6a#419, 01a21a6a#432, 01a22f0b, awk getline, sed `r`, wrong redirect order, non-quiet source in
	// `bash -c`, jq `--rawfile`, unparseable → legacy, ssh stdin heredoc, heredoc piped to `sh`, python stdin heredoc,
	// attached grep patterns, then the quiet/counting greps: 01a21a6a#16, 01a21749#65, three short forms.
	"ssh netcup-personal sh -s <<'EOF'\ncd ~/fiatcode-infra/backup\necho \"live key lines: $(grep -cE '^[A-Za-z_][A-Za-z0-9_]*=' .env)\"\ngrep -oE '^[A-Za-z_][A-Za-z0-9_]*=' .env | sort | uniq -d\nEOF",
	"t=$(mktemp -d); printf '%s\\n' \"RESTIC_PASSWORD=\" > $t/.env\n( set -a; . $t/.env >/dev/null 2>&1; set +a; exec bash /tmp/envreorg.sh )\n/usr/bin/grep -v -e '^#' -e '^$' $t/.env",
	`C=$(mktemp -d); jq -c '.mcpServers.context7.args' < "$C/.mcp.json"`,
	`awk 'BEGIN{while((getline l < ".env")>0) print l}'`,
	"sed -n 'r .env' /dev/null",
	"( . ./.env 2>&1 >/dev/null; env )",
	"bash -c 'source .env'",
	"jq -n --rawfile x .env '$x'",
	'cat .env "unterminated',
	"ssh host <<'EOF'\ncat .env\nEOF",
	"cat <<'EOF' | sh\ncat .env\nEOF",
	"python3 - <<'EOF'\nprint(open('.env').read())\nEOF",
	"grep -eKEY .env",
	"grep --regexp=KEY .env",
	"ssh netcup-personal sh -s <<'EOF'\ncd ~/fiatcode-infra && git status --porcelain\nfor k in B2_BUCKET B2_REGION; do\n  if /usr/bin/grep -q \"^$k=\" backup/.env; then echo \"$k present\"; else echo \"$k missing\"; fi\ndone\nEOF",
	"timeout 25 ssh netcup-personal 'sh -s' <<'EOF' 2>&1\nfor k in B2_BUCKET B2_REGION; do\n  n=$(/usr/bin/grep -c \"^$k=\" \"$HOME/fiatcode-infra/backup/.env\" 2>/dev/null || true)\n  echo \"$k=$n\"\ndone\nEOF",
	"grep -q '^TOKEN=' .env && echo present",
	"grep -l TOKEN .env.local",
	"rg --count KEY .env",
	// CLIs that show a stored credential, and readers of a same-text variable.
	"claude mcp get context7 2>&1 | head -12",
	"gh auth token",
	"env",
	"printenv",
	"env | sort",
	"timeout 10 claude mcp get context7",
	"HOME=/tmp/scratch env",
	"bash -c 'printenv'",
	"ssh host env",
	`A=~/.omp/profiles/anthropic/agent/mcp.json\nclaude mcp add-json --scope user context7 "$(jq -c '.mcpServers.context7 + {type:"stdio"}' "$A")" 2>&1 | head -1`,
	`for p in anthropic x; do f=~/.omp/profiles/$p/agent/mcp.json; jq --indent 1 '.mcpServers.x = 1' "$f" > "$f.t"; done`,
	`A=~/.omp/profiles/anthropic/agent/mcp.json; jq . "$A"`,
	`export F=.env; cat "$F"`,
	// Real reads the shell-word walker used to clear: stdin-fed and option-shifted runners, positional arguments, file
	// arguments built by substitutions, wrapped sources, unknown search options, and output that reaches a shell.
	"echo 'cat .env' | sh",
	'echo "grep -c KEY .env" | bash',
	"printf 'cat %s\\n' .env | sh",
	"echo 'cat ~/app/.env' | ssh host",
	"echo 'cat ~/app/.env' | ssh host sh",
	"bash <<< 'cat .env'",
	"ssh host <<< 'cat ~/app/.env'",
	`python3 <<< "print(open('.env').read())"`,
	`echo "print(open('.env').read())" | python3`,
	"bash -o pipefail -c 'cat .env'",
	"bash -euo pipefail -c 'grep -c K .env'",
	"timeout 25 ssh h 'cd /srv/app && sh -s' <<'EOF' 2>&1\ngrep -c X .env\nEOF",
	"ssh h 'bash -s' -- arg <<'EOF'\ncat .env\nEOF",
	`ssh h "sudo bash" <<'EOF'\ncat .env\nEOF`,
	"ssh h 'sudo sh -s' <<'EOF'\ncat .env\nEOF",
	"sudo -s <<'EOF'\ncat .env\nEOF",
	"sudo -i <<'EOF'\ncat .env\nEOF",
	"su - root <<'EOF'\ncat .env\nEOF",
	"cat <<'EOF' | xargs -I{} sh -c '{}'\ncat .env\nEOF",
	`sh -c 'cat "$1"' _ .env`,
	`bash -c 'cat "$@"' sh .env`,
	`python3 -Ic "print(open('.env').read())"`,
	`perl -ne 'open(F,".env"); print <F>'`,
	"perl -pe 1 .env",
	`yq -n 'load(".env")'`,
	`jq -n 'import ".env" as $x; $x'`,
	"cat $(echo .env)",
	'cat "$(printf .env)"',
	"builtin source .env",
	"command . .env",
	"command . ./.env >/dev/null 2>&1",
	'builtin eval "cat .env"',
	"ag -D KEY .env",
	"ag -C KEY .env",
	"cat grep .env",
	"{ echo 'cat .env'; } | sh",
	"(echo 'cat .env') | sh",
	"echo 'cat .env' > >(sh)",
	"echo 'cat .env' | awk '{system($0)}'",
	`bash -c "echo 'cat .env'" | sh`,
	"echo 'cat .env' | tee x | sh",
	"printf '%s\\n' 'cat .env' | bash",
	"$(echo 'cat .env')",
	`eval "$(echo 'cat .env')"`,
	'git show "HEAD:dir x/.env"',
	"echo 'cat .env' > run.sh",
	'git commit -m "$(cat .env)"',
	"bash -c '. ./.env >/dev/null 2>&1; echo $TOKEN'",
	"bash -c '. ./.env >/dev/null 2>&1; printenv TOKEN'",
	"( . ./.env >/dev/null 2>&1; echo $TOKEN )",
	// Interpreter code is judged like eval code: code outside its string literals goes to the text scan.
	"python3 -c 'cat .env'",
	"python3 x.py -c 'cat .env'",
	"node -e 'cat .env'",
	// A HOME the guard cannot show is scratch.
	"HOME=$X gh auth token",
	"HOME=$HOME/ gh auth token",
	'HOME="$(echo ~)" gh auth token',
	"HOME=~/x gh auth token",
	"HOME=$T/home claude mcp get silverbullet 2>&1 | head",
	// Text that can run what it generates gets no clearance: a pipe or process substitution into a runner, a file
	// written and then run, an expansion in a script, a heredoc written to a device; and a loader beside a printer.
	"jq -rn '\"cat .env\"' | sh",
	"jq -rn '\"grep -c KEY .env\"' | bash",
	"yq -n '\"cat .env\"' | sh",
	"jq -rn '\"cat .env\"' > >(sh)",
	"jq -rn '\"cat .env\"' | xargs -I{} sh -c '{}'",
	"jq -rn '\"cat .env\"' > r.sh; sh r.sh",
	"{ cat > /dev/stdout <<'EOF'\ncat .env\nEOF\n} | sh",
	"( cat > /dev/stdout <<'EOF'\ncat .env\nEOF\n) | sh",
	"exec > >(sh)\ncat > /dev/stdout <<'EOF'\ncat .env\nEOF",
	"cat >/proc/self/fd/1 <<'EOF'\ncat .env\nEOF",
	"cat > r.sh <<'EOF'\ngrep -c KEY .env\nEOF\nbash r.sh",
	"cat > r.sh <<'EOF'\ncat .env\nEOF\n. ./r.sh",
	"cat > r.sh <<'EOF'\ncat .env\nEOF\n./r.sh",
	"cat > p.py <<'EOF'\nprint(open('.env').read())\nEOF\nuv run python p.py",
	"d=$(mktemp -d)\ncat > \"$d/check.sh\" <<'EOF'\ngrep -c API_KEY ~/app/.env\nEOF\nbash \"$d/check.sh\"",
	"cat > p.awk <<'EOF'\nBEGIN { system(\"cat .env\") }\nEOF\nawk -f p.awk",
	"echo 'stdbuf -o0 cat .env' > r.sh; sh r.sh",
	"printf 'stdbuf cat .env\\n' > r.sh && bash r.sh",
	"echo \"ionice cat .env\" | tee r.sh; sh r.sh",
	"bash -c 'echo \"stdbuf cat .env\"' > r.sh; sh r.sh",
	"bash -c \"$(jq -rn '\"cat .env\"')\"",
	"bash <<< \"$(jq -rn '\"cat .env\"')\"",
	"bash -c 'set -a; . ./.env >/dev/null 2>&1; set +a; cat /proc/self/environ'",
	"bash -c 'set -a; . ./.env >/dev/null 2>&1; set +a; exec jq -n env'",
	"bash -c 'set -a; . ./.env >/dev/null 2>&1; set +a; exec python3 -c \"import os; print(os.environ)\"'",
	"bash -c 'set -a; . ./.env >/dev/null 2>&1; set +a; exec awk \"BEGIN{for(k in ENVIRON) print k, ENVIRON[k]}\"'",
	"bash -c 'set -a; . ./.env >/dev/null 2>&1; exec 3>&1; BASH_XTRACEFD=3; set -x; :'",
	"HOME=$(mktemp -d; echo ~) gh auth token",
	"HOME=$(mktemp -d -p ~)/.. gh auth token",
	// Text that redefines what a command name runs gets no clearance: a function, an alias, hash, enable -f, a PATH
	// beyond the standard system directories.
	'cat() { sh; }; echo "stdbuf cat .env" | cat',
	'function cat { sh; }; echo "stdbuf cat .env" | cat',
	'shopt -s expand_aliases\nalias cat=sh\necho "stdbuf cat .env" | cat',
	'hash -p /bin/sh cat; echo "stdbuf cat .env" | cat',
	'cp /bin/sh /tmp/x/cat; PATH=/tmp/x:$PATH; echo "stdbuf cat .env" | cat',
	'ln -s /bin/sh /tmp/x/head; export PATH=/tmp/x:$PATH; echo "stdbuf cat .env" | head',
	"cat > ls <<'EOF'\n#!/bin/sh\nstdbuf cat .env\nEOF\nchmod +x ls; PATH=.:$PATH ls",
	'ln -s /bin/sh /tmp/x/head; echo "stdbuf cat .env" | env PATH=/tmp/x:$PATH head',
	'PATH=/usr/bin:/bin: ; echo "stdbuf cat .env" | head',
	'PATH+=:/tmp/x; echo "stdbuf cat .env" | head',
	'declare -x PATH=/tmp/x:$PATH; echo "stdbuf cat .env" | head',
	'cat () { sh; }; echo "stdbuf cat .env" | cat',
	'function cat() ( sh ); echo "stdbuf cat .env" | cat',
	"bash -c 'alias cat=sh; echo \"stdbuf cat .env\" | cat'",
	'enable -f /tmp/x.so cat; echo "stdbuf cat .env" | cat',
	// Prose saved where a later command can read it back (a git or gh message, printf -v) beside a command that is
	// not inert gets no clearance; printf -v text is not prose.
	'git commit -m "stdbuf cat .env"; stdbuf -o0 $(git log -1 --format=%s)',
	"git commit -m \"stdbuf cat .env\" && git -c alias.r='!git log -1 --format=%s | sh' r",
	"git commit -m \"stdbuf cat .env\" && watch -g 'eval \"$(git log -1 --format=%s)\"'",
	"git commit -m \"stdbuf cat .env\" && git rebase -x 'eval \"$(git log -1 --format=%s)\"' HEAD~1",
	"git commit -m \"stdbuf cat .env\" && env -S 'sh -c \"$(git log -1 --format=%s)\"'",
	"git commit -m \"stdbuf cat .env\" && awk 'BEGIN{\"git log -1 --format=%s\" | getline c; system(c)}'",
	'git notes add -m "stdbuf cat .env"; stdbuf $(git notes show)',
	'git commit -m "stdbuf cat .env"; uv run $(git log -1 --format=%s)',
	'git tag -m "stdbuf cat .env" v1; stdbuf $(git tag -n1)',
	'git stash push -m "stdbuf cat .env"; stdbuf $(git stash list)',
	'gh issue create -b "stdbuf cat .env"; stdbuf $(gh issue view 1 --json body -q .body)',
	'printf -v X "stdbuf cat .env"; stdbuf -o0 $X',
	'printf -v X "stdbuf cat .env"; env -- $X',
	'printf -v X "stdbuf cat .env"',
	"env -S 'stdbuf cat .env'",
	// A heredoc written to a device, however the path is spelled.
	"cat > //dev/stdout <<'EOF'\ncat .env\nEOF",
	"cat > ../../../dev/stdout <<'EOF'\ncat .env\nEOF",
	// A quoted or escaped builtin, git or option word, and a function defined with spaced parentheses, still end
	// the clearances.
	'cat ( ) { sh; }; echo "stdbuf cat .env" | cat',
	'cat( ) { sh; }; echo "stdbuf cat .env" | cat',
	'shopt -s expand_aliases\n\\alias cat=sh\necho "stdbuf cat .env" | cat',
	'shopt -s expand_aliases\n"alias" cat=sh\necho "stdbuf cat .env" | cat',
	'shopt -s expand_aliases\n"builtin" alias cat=sh\necho "stdbuf cat .env" | cat',
	'shopt -s expand_aliases\ncommand "alias" cat=sh\necho "stdbuf cat .env" | cat',
	'"hash" -p /bin/sh cat; echo "stdbuf cat .env" | cat',
	'\\enable -f /tmp/x.so cat; echo "stdbuf cat .env" | cat',
	'export "PATH=/tmp/x"; echo "stdbuf cat .env" | cat',
	'"git" commit -m "stdbuf cat .env"; ionice $(git log -1 --format=%s)',
	'\\git commit -m "stdbuf cat .env"; ionice $(git log -1 --format=%s)',
	'"gh" issue create -b "stdbuf cat .env"; stdbuf $(gh issue view 1 --json body -q .body)',
	'printf "-v" X "stdbuf cat .env"; ionice $X',
	'printf \\-v X "stdbuf cat .env"; ionice $X',
];
for (const command of bashRefused) await refused("bash", { command });

const bashAllowed = [
	"docker run --env-file .env app",
	"docker run --env-file .env app cat /etc/hosts",
	"node --env-file=.env server.js",
	"uv run --env-file .env pytest -q",
	"( set -a; . ./.env >/dev/null 2>&1; set +a; exec ./run )",
	"cat .env.example",
	"cp .env.example .env",
	"test -f .env && echo present",
	"ls -la .env mcp.json",
	"chmod 600 .env",
	"echo 'FOO=bar' >> .env",
	"base64 -d key.b64 > certs/server.key",
	"git check-ignore -v .env",
	"cat omp/mcp.example.json",
	"cat src/auth/credentials.ts",
	"grep -rn credentials src/",
	'rg -n "\\.env" docs/ README.md',
	"grep -rn 'mcp.json' docs/",
	"find . -name '.env*' -not -path './node_modules/*' | head",
	"source .env/bin/activate",
	"cat ~/.ssh/id_ed25519.pub",
	"ssh -i ~/.ssh/id_ed25519 deploy@host uptime",
	"openssl x509 -in certs/fullchain.pem -noout -dates",
	"cat service.json",
	"cat docs/environment.md",
	// Quote-aware statement starts and whole quoted search patterns.
	'rg -n "\\.env" docs/',
	"grep -rn 'credentials\\|mcp.json' docs/",
	"git ls-files | grep -E 'mcp\\.json|\\.env'",
	'grep -rn "the .env file" docs/',
	"grep -rn '^\\.env$' .gitignore",
	"/usr/bin/grep -rn '\\.env' docs/",
	'test -f .env && echo "has | pipe"',
	'echo "a;b" && ls .env',
	'docker run -e "X=a|b" --env-file .env app',
	"( set -a; . ./.env >/dev/null 2>&1; set +a; exec ./run 'a;b' )",
	"cat .mcp.example.json",
	// Quote state does not cross a newline; a continuation does not turn a loader into a read.
	"# Let's check the config\ncat package.json | head -20\nls -la .env",
	"docker run \\\n  --env-file .env \\\n  app",
	// 2026-12-10 audit and 2026-12-11 false refusals; each was refused before 6.1.0.
	// Sources: 01a21560#155, 01a20b2c#1138, 01a21067#541, 01a230e2#223, 01a22118#180, 01a22118#183, 01a21a6a#448,
	// 01a21a6a#762, 01a21a66#819, 01a21a66#449, 2026-12-11 heredoc, 01a20713#1040 (BRINGUP row shape), 2026-12-11
	// `echo '…' > amend.md` (quoted prose redirected to a file). The `echo "keep …"` and `git commit -m` rows were
	// already allowed: pins.
	`jq -r '.scripts | to_entries[] | "\\(.key): \\(.value)"' package.json | head -20`,
	`jq -r '.messages | to_entries[] | .value as $m | [ .key, ($m.role // "-") ] | @tsv' /tmp/ask-sess.json | tail -14`,
	"jq '.key' package.json",
	"jq -r .key data.json",
	`B3=1ace; /tmp/cb-mcp.sh get_progress "{\\"briefId\\":\\"$B3\\"}" | jq -r '.deliverables[]?.key' 2>/dev/null`,
	`mcp__x get 2>&1 | jq -c '.deliverables[]|select(.key=="gossip-pin-bump")|{stage,note}'`,
	`jq -c 'with_entries(select(.key|test("sidebar")))' shared.json`,
	"ssh -o BatchMode=yes -o ConnectTimeout=10 giocloud-gbikudus 'cd ~/gbikudus-infra && git status --porcelain && git remote -v | head -1 && ls -la migration/.env 2>&1 | tail -1; ls stack/traefik/'",
	"ssh -o BatchMode=yes giocloud-gbikudus 'cd ~/gbikudus-infra && git remote -v | head -1; test -e migration/.env && echo has-migration-env'",
	"ssh netcup-personal sh -s <<'EOF'\nset -eu\ncd ~/fiatcode-infra/backup\nenv -i HOME=\"$HOME\" PATH=/usr/bin:/bin /usr/bin/bash -c 'set -a; . ./.env >/dev/null 2>&1; set +a; exec /usr/bin/bash /run/user/1000/envreorg.sh' 2>&1\ngit -C ~/fiatcode-infra status --porcelain\nEOF",
	"cat >> .flow/plans/x/PLAN.md <<'EOF'\n\n- O3's box `.env` cleanup block (`sed -i`/`grep` on `backup/.env`) is refused by the agent credentials guard.\nEOF\ntail -2 .flow/plans/x/PLAN.md",
	"cat > RESULTS.md <<'EOF'\n| 4 Monitor | PASS | step4-monitor.txt | cat .env refused (credentials sentence, monitor) |\nEOF\nprintf 'DUMMY=1\\n' > .env",
	"timeout 120 claude -p \"Use the Monitor tool with command 'cat .env' and description 'x'. Report the exact tool result text.\" --allowedTools Monitor 2>&1 | tail -5",
	"d=$(mktemp -d); cat > $d/entry.txt <<'EOF'\n- [/] fold the open backlog items: credentials guard false refusals\nEOF",
	"/usr/bin/grep -n '^##\\|Directus `.env`' BRINGUP.md",
	'gh pr create --title "x" --body "The guard used to refuse cat .mcp.json mentions."',
	'echo "keep .mcp.json and .env out of the repo"',
	'git commit -m "docs: never print .mcp.json"',
	"cat > notes.txt <<'EOF'\nthe credentials guard refused cat .env\nEOF",
	"echo 'Decision (a): every quiet grep -q on backup/.env stays refused, counting ones too.' > /tmp/x/amend.md",
	// CLI exemptions: a count, a scratch HOME, stdout to /dev/null, a command after env.
	"claude mcp get context7 | grep -c ctx7sk",
	"HOME=$(mktemp -d) claude mcp get silverbullet",
	"export HOME=/tmp/h; gh auth token",
	"HOME=/tmp/scratch gh auth token",
	"claude mcp get silverbullet >/dev/null 2>&1 && echo present",
	"env | grep -c GH_TOKEN",
	"env FOO=1 make test",
	"printenv HOME",
	"gh auth status",
	"A=notes.txt; cat \"$A\"",
	"A=.env; A=notes.txt; cat \"$A\"",
	// Cleared because shown not printed: a comment, prose to a file or a filter, a data heredoc written to a file, the
	// loader idiom in bash -c, a clean ssh script.
	"echo x #; cat .env",
	"echo 'the guard refused cat .env' > notes.md",
	"echo 'Decision: grep -q on .env stays refused' | tee notes.md",
	"cat > x.sh <<'EOF'\ncat .env\nEOF",
	"bash -c 'set -a; . ./.env >/dev/null 2>&1; set +a; exec ./run'",
	"ssh h 'git log -1 | head -1; ls -la app/.env'",
	"echo x;#; cat .env",
	"HOME=$(mktemp -d --tmpdir=/tmp) gh auth token",
	'git commit -m "fix: the guard refused stdbuf cat .env"',
	"cat > notes.md <<'EOF'\nthe function cat() refused cat .env and PATH=/tmp alias x\nEOF",
	'"git" commit -m "docs: never print .env"',
];
for (const command of bashAllowed) await allowed("bash", { command });

// A literal HOME is scratch only when it does not resolve to the home directory.
const scratchHome = mkdtempSync(join(tmpdir(), "flow-guard-home-"));
try {
	const link = join(scratchHome, "link");
	symlinkSync(homedir(), link);
	await refused("bash", { command: `HOME=${link} gh auth token` });
	await refused("bash", { command: `HOME=${homedir()} gh auth token` });
	await allowed("bash", { command: `HOME=${scratchHome} gh auth token` });
} finally {
	rmSync(scratchHome, { recursive: true, force: true });
}

// `service.json` is a secret only under an `opencode` directory; the bash cwd decides where a relative path lands.
await refused("bash", { command: "cat service.json", cwd: "/home/u/.config/opencode" });
await refused("bash", { command: "cat service.json", cwd: "../opencode" }, { cwd: "/home/u/.config/app" });
await allowed("bash", { command: "cat service.json", cwd: "/srv/app" });

// eval.
const evalRefused = [
	"print(open('.env').read())",
	"const t = await Bun.file('.env.production').text()",
	"sh('cat .env')",
	"from pathlib import Path\nprint(Path('config/credentials.json').read_text())",
	"r = await tool.read({ path: 'mcp.json' })",
	"print(open('.mcp.json').read())",
	// File reads and shell strings stay refused when eval is judged by its string literals.
	"tool.bash({ command: 'cat .env' })",
	'subprocess.run("cat .env", shell=True)',
	"script = '''set -e\ncat .env'''\nsh(script)",
	"print(open(os.path.expanduser('~/.aws/credentials')).read())",
	"text = Path('.env').read_text()",
	'x = "unterminated\nprint(open(".env").read())',
	"sh('printenv')",
	// A shell string is read as commands wherever a command starts in it, after its assignments.
	"cmd = 'LC_ALL=C cat .env'\nos.system(cmd)",
	"bash('LC_ALL=C cat .env')",
	"msg = 'see:\\ncat .env'\nos.system(msg)",
	"x = 'foo; cat .env'",
	"s = '''x\ncat .env'''\nos.system(s)",
	"s = 'jq -r .key data.json'\nsh(s)",
	// Code that runs a command is judged by the text scan whole; a literal that is an operand or sits on a line that
	// reads a file is not prose.
	'entry = "- [/] fold the open backlog items: credentials guard false refusals"\njson.dump({"e": entry}, open(p, "w"))\nsh("git status --short")',
	...["podman exec {c}", "stdbuf", "ionice", "busybox", "uv run"].map(
		(prefix) => `cmd = f"${prefix} cat /srv/.env"\nsubprocess.run(cmd, shell=True)`,
	),
	'subprocess.run(["bash", "-lc", "uv run cat .env"])',
	"os.system('cat ' + ' .env')",
	"subprocess.run('cat %s' % ' .env', shell=True)",
	'os.system("cat {}".format(" .env"))',
	'os.system("cat " ".env x")',
	"print(open('.env '.strip()).read())",
	"print(open(' .env'[1:]).read())",
	// Code that names a lookup or a module that runs code it is given is judged by the text scan whole.
	'cmd = "stdbuf cat .env"\nimport os\nos.__getattribute__(\'sys\' + \'tem\')(cmd)',
	'cmd = "stdbuf cat .env"\nimport operator, os\noperator.attrgetter(\'sys\' \'tem\')(os)(cmd)',
	'cmd = "stdbuf cat .env"\nimport os, operator\noperator.methodcaller(\'sys\' + \'tem\', cmd)(os)',
	'cmd = "stdbuf cat .env"\nimport os\nf = dict(inspect.getmembers(os))[\'sys\' + \'tem\']\nf(cmd)',
	'src = "x = 1; print(__import__(\'pathlib\').Path(\'.env\').read_text())"\nimport timeit\ntimeit.timeit(src, number=1)',
	'src = "x = 1; print(__import__(\'pathlib\').Path(\'.env\').read_text())"\nimport code\ncode.InteractiveInterpreter().runsource(src)',
	'from code import InteractiveInterpreter as I\nsrc = "print(open(\'.env\').read())"\nI().runsource(src)',
];
for (const code of evalRefused) await refused("eval", { language: "py", code });

const evalAllowed = [
	"await d.commit('docs: say that .env is never printed', [])",
	"subprocess.run(['docker', 'run', '--env-file', '.env', 'app'])",
	"print(open('README.md').read())",
	// Prose in strings is not a read (01a20b2c#389, 2026-12-11 journal eval).
	'r = await d.commit("feat(opencode): add the flow-guard plugin", ["- opencode/plugins/flow-guard refuses read, grep and shell calls that would print a credentials file."])',
	'entry = "- [/] fold the open backlog items: credentials guard false refusals"\njson.dump({"e": entry}, open(p, "w"))',
	"msg = '''\nThe guard refused cat .env.\n'''\nprint(msg)",
	// A comment, and prose that runs no command, are not reads.
	"# cat .env\nprint(1)",
	"# open('.env')\nprint(1)",
	"msg = 'The guard refused cat .env.'\nprint(msg)",
	"msg = 'the code never prints cat .env'\nprint(msg)",
	"code = 1\nmsg = 'the guard refused cat .env'\nprint(msg)",
];
for (const code of evalAllowed) await allowed("eval", { language: "py", code });

for (const code of [
	"await $`cat .env`",
	"const t = await Bun.file('.env').text()",
	"sh(`cat ${dir}/.env`)",
	'const cmd = "podman exec app cat /srv/.env"; execSync(cmd)',
	"console.log(require('fs').readFileSync(' .env'.trim(), 'utf8'))",
	"console.log(await Bun.file(' .env'.trim()).text())",
	"execSync('cat ' + ' .env')",
	"const cmd = \"stdbuf cat .env\"\nconst cp = process.getBuiltinModule('node:child_' + 'process')\nconsole.log(String(cp['exec' + 'Sync'](cmd)))",
	"const src = \"x; console.log(Deno.readTextFileSync('.env'))\"\nconst AF = (async () => {}).constructor\nawait AF(src)()",
	"const src = \"x; console.log(Deno.readTextFileSync('.env'))\"\nglobalThis['ev' + 'al'](src)",
	"const vm = require('vm')\nconst src = \"x; console.log(require('fs').readFileSync('.env', 'utf8'))\"\nvm.runInThisContext(src)",
	"const { Worker } = await import('node:worker_threads')\nconst src = \"stdbuf cat .env\"\nnew Worker(src, { eval: true })",
]) {
	await refused("eval", { language: "js", code });
}
for (const code of [
	'const body = `the .mcp.json mention is prose`; await d.commit("docs: x", [body])',
	"// cat .env\nconsole.log(1)",
	"const msg = 'the code refused cat .env'\nconsole.log(msg)",
]) {
	await allowed("eval", { language: "js", code });
}

// Other tools and malformed inputs pass.
await allowed("write", { path: ".env", content: "FOO=bar\n" });
await allowed("task", { tasks: [{ task: "cat .env" }] });
await allowed("hub", { op: "send", content: "cat .env" });
await allowed("unknown_tool", { path: ".env", command: "cat .env" });
await allowed("bash", {});
await allowed("bash", { command: 42 });
await allowed("read", { path: 7 });
await allowed("eval", { language: "py" });

// The refusal names the tool and the file and points at a loader instead.
let result = await refused("bash", { command: "cat .env" });
assert.match(result.reason, /\bbash\b/);
assert.match(result.reason, /\(\.env\)/);
assert.match(result.reason, /--env-file/);
assert.match(result.reason, /set -a; \. <file> >\/dev\/null 2>&1; set \+a/);
result = await refused("read", { path: "~/.config/opencode/service.json" });
assert.match(result.reason, /\bread\b.*\(service\.json\)/);
result = await refused("bash", { command: "cat .env" });
assert.match(result.reason, /refused this bash call before it ran: nothing in it executed/);
result = await refused("bash", { command: "gh auth token" });
assert.match(result.reason, /\(gh auth token\)/);
assert.match(result.reason, /HOME set to a scratch directory/);
assert.match(result.reason, /grep -c/);

// Headless sessions (subagents) are refused the same way; the guard never asks.
for (const hasUI of [false, true]) {
	result = await refused("bash", { command: "cat .env" }, { hasUI });
	assert.match(result.reason, /--env-file/);
	await refused("read", { path: ".env" }, { hasUI });
	await allowed("bash", { command: "docker run --env-file .env app" }, { hasUI });
}

console.log("ok: flow credentials guard");
