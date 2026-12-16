// The Claude Code port's publication rule (claude-code/hooks/guard/publication.ts and its place in the tool.call hook):
// the segment matcher over the shared corpus, the one dialog per call and its answers, settings hooks and scope gating
// before the dialog, OMP's stale-acceptance refusal (with the `gh api` pull-request targets and the cloud placement
// rule), and the cloud delivery exemption with the session checkout it records.
// Dependency-free: Node native TypeScript stripping and Bun both load the modules directly.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "../claude-code/hooks/guard.ts";
import { sessionCheckout } from "../claude-code/hooks/guard/cloud.ts";
import { PUBLICATION_PATTERNS } from "../claude-code/hooks/guard/omp/patterns.ts";
import {
	exemptDelivery,
	PUBLICATION_OPTIONS,
	publicationQuestion,
	publicationSegments,
	publicationStaleRefusal,
} from "../claude-code/hooks/guard/publication.ts";
import { gateAvailability } from "../claude-code/hooks/guard/scope.ts";
import { worktreeIdentity } from "../claude-code/hooks/guard/tree.ts";
import { createNodeHost, engineOf } from "./claude-code-host.mjs";
import { mustNotPrompt, mustPrompt } from "./fixtures/bash-pattern-corpus.mjs";

const REFUSED = "Flow publication refused by the user; the command did not run.";
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "claude-code-publication.")));
const home = join(scratch, "home");
mkdirSync(home);
// The user's own git config must not change what the exemption sees: every git run here, the guard's included,
// reads an empty global config and no system config.
process.env.GIT_CONFIG_GLOBAL = join(home, ".gitconfig");
process.env.GIT_CONFIG_NOSYSTEM = "1";
writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");

// `env` spelled out: Bun's children otherwise miss the git config variables set above.
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: process.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// A repository at `path` with one commit on `main`, then on `branch` when given, and `remotes` ({ name: url }).
function repository(path, { branch, remotes = {}, defaults = {} } = {}) {
	mkdirSync(path, { recursive: true });
	git(path, "init", "-q", "-b", "main");
	git(path, "config", "user.email", "flow-test@example.invalid");
	git(path, "config", "user.name", "Flow Test");
	writeFileSync(join(path, "app.txt"), "v1\n");
	git(path, "add", "app.txt");
	git(path, "commit", "-qm", "base");
	for (const [name, url] of Object.entries(remotes)) git(path, "remote", "add", name, url);
	for (const [name, branchName] of Object.entries(defaults)) {
		git(path, "update-ref", `refs/remotes/${name}/${branchName}`, "HEAD");
		git(path, "symbolic-ref", `refs/remotes/${name}/HEAD`, `refs/remotes/${name}/${branchName}`);
	}
	if (branch !== undefined) git(path, "switch", "-q", "-c", branch);
	return path;
}

// Records an acceptance of the current tree for scope `demo`, as flow_gate accept writes it.
async function accept(repo) {
	writeFileSync(join(repo, ".git/info/exclude"), "/.flow/\n");
	const identity = await worktreeIdentity(createNodeHost({ cwd: repo, env: { HOME: home } }), repo);
	const state = {
		version: 1,
		scopes: { demo: { approvals: {}, acceptance: { ...identity, recordedAt: "2026-12-15T00:00:00.000Z", source: "test" } } },
	};
	mkdirSync(join(repo, ".flow/runtime"), { recursive: true });
	writeFileSync(join(repo, ".flow/runtime/gates.json"), `${JSON.stringify(state, null, 2)}\n`);
}

const staleSentence = (cmd, repo) =>
	`Flow governance guard refused this ${cmd} before it ran: no acceptance recorded in ${repo} matches its current tree (stale: demo). Run the closure review, then flow_gate accept for the changed tree; or flow_gate clear a scope that is already integrated.`;

// A fresh hooks instance: register through a fake `on`, keeping the plain tool.call hook and its .catch.
function toolCallHook() {
	const recorded = [];
	register((event, ...rest) => {
		const entry = { event, matcher: rest.length === 2 ? rest[0] : undefined, hook: rest.at(-1), catch: undefined };
		recorded.push(entry);
		return {
			catch(handler) {
				entry.catch = handler;
			},
		};
	});
	return recorded.find(({ event, matcher }) => event === "tool.call" && matcher === undefined);
}

// One Bash call through the hook, as the engine runs it: a throw goes to the .catch.
async function call(host, command, hook = toolCallHook(), tool = "Bash") {
	const calls = [];
	const next = async (event) => {
		next.called = true;
		calls.push(event);
		return { result: "ran" };
	};
	next.called = false;
	const event = { tool, command };
	let answer;
	try {
		answer = await hook.hook(engineOf(host), event, next);
	} catch {
		answer = await hook.catch(engineOf(host), event, next);
	}
	return { answer, ran: calls.length };
}

try {
	// The engine's platform is read once per module (guard/host.ts), so the off-Linux case runs in a process of its own.
	if (process.env.PUBLICATION_OFF_LINUX === "1") {
		const host = createNodeHost({ cwd: scratch, env: { HOME: home }, platform: "darwin", answers: ["Approve"] });
		const { answer, ran } = await call(host, "gh release create v1");
		assert.deepEqual(answer, { deny: await gateAvailability(host) });
		assert.ok(answer.deny.includes('"darwin"'));
		assert.equal(ran, 0);
		assert.equal(host.asked.length, 0);
		const other = await call(host, "ls -la");
		assert.equal(other.ran, 1, "off Linux a command that publishes nothing still runs");
		rmSync(scratch, { recursive: true, force: true });
		process.exit(0);
	}
	execFileSync(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url)], {
		env: { ...process.env, PUBLICATION_OFF_LINUX: "1" },
		stdio: ["ignore", "inherit", "inherit"],
	});

	// --- Patterns and segments ---------------------------------------------------------------------------------------

	const loadPatterns = `
import json, sys, yaml
print(json.dumps((yaml.safe_load(open(sys.argv[1])) or {}).get("bash", {}).get("patterns") or []))
`;
	const profile = join(root, "omp", "profiles", "anthropic", "config.yml");
	const derived = JSON.parse(execFileSync("uv", ["run", "--with", "pyyaml", "python", "-c", loadPatterns, profile], { encoding: "utf8" }))
		.filter((rule) => rule.approval === "prompt")
		.map((rule) => rule.match);
	assert.deepEqual([...PUBLICATION_PATTERNS], derived, "the generated patterns are the profile's prompt rules, in order");

	for (const command of mustPrompt) assert.ok(publicationSegments(command).length > 0, `must prompt: ${command}`);
	for (const command of mustNotPrompt) assert.deepEqual(publicationSegments(command), [], `must not prompt: ${command}`);

	for (const command of ["cd x && git push", 'true; "git" push', 'echo "$(git push)"', "echo `git push`"]) {
		assert.deepEqual(publicationSegments(command), ["git push"], `a segment publishes: ${command}`);
	}
	assert.deepEqual(publicationSegments("git push a b && gh release create v1"), ["git push a b", "gh release create v1"]);
	assert.deepEqual(publicationSegments("git push a; git push a"), ["git push a"], "duplicates are removed");
	assert.deepEqual(publicationSegments("ls -la"), []);

	// --- The dialog ----------------------------------------------------------------------------------------------------

	const plain = join(scratch, "plain");
	mkdirSync(plain);
	const session = (options = {}) => createNodeHost({ cwd: plain, env: { HOME: home }, ...options });

	{
		const command = "git push a b && gh release create v1";
		const host = session({ answers: ["Approve"] });
		const { answer, ran } = await call(host, command);
		assert.deepEqual(answer, { result: "ran" });
		assert.equal(ran, 1, "Approve runs the command once");
		assert.equal(host.asked.length, 1, "one dialog per call, however many segments publish");
		const question = publicationQuestion(command, ["git push a b", "gh release create v1"]);
		assert.equal(
			question,
			"Flow publication: run this command once?\nCommand: git push a b && gh release create v1\nPublishes: git push a b\nPublishes: gh release create v1",
		);
		assert.equal(host.asked[0].question, question);
		assert.deepEqual(host.asked[0].options, ["Approve", "Refuse"]);
		assert.deepEqual(PUBLICATION_OPTIONS, ["Approve", "Refuse"]);
	}

	for (const answers of [["Refuse"], ["approve"], ["Approve "], ["go ahead"], []]) {
		const host = session({ answers });
		const { answer, ran } = await call(host, "git push origin feature");
		assert.deepEqual(answer, { deny: REFUSED }, `answer ${JSON.stringify(answers[0])} refuses`);
		assert.equal(ran, 0);
		assert.equal(host.asked.length, 1);
	}

	{
		const host = session();
		const { answer, ran } = await call(host, "ls -la");
		assert.deepEqual(answer, { result: "ran" });
		assert.equal(ran, 1);
		assert.equal(host.asked.length, 0, "a command that publishes nothing raises no dialog");
	}

	// --- Settings hooks and scope gating -------------------------------------------------------------------------------

	const hookSettings = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "AskUserQuestion", hooks: [] }] } });
	{
		const cwd = join(scratch, "hooked");
		mkdirSync(join(cwd, ".claude"), { recursive: true });
		writeFileSync(join(cwd, ".claude/settings.json"), hookSettings);
		const host = createNodeHost({ cwd, env: { HOME: home }, answers: ["Approve"] });
		const { answer, ran } = await call(host, "gh release create v1");
		assert.ok(answer.deny?.includes(join(cwd, ".claude/settings.json")), `a settings hook in the session cwd refuses: ${answer.deny}`);
		assert.equal(ran, 0);
		assert.equal(host.asked.length, 0);
	}
	{
		const cwd = join(scratch, "hooked-checkout");
		const checkout = repository(join(cwd, "o/r"));
		mkdirSync(join(checkout, ".claude"));
		writeFileSync(join(checkout, ".claude/settings.json"), hookSettings);
		const host = createNodeHost({ cwd, env: { HOME: home }, answers: ["Approve"] });
		const { answer, ran } = await call(host, "gh release create v1");
		assert.ok(answer.deny?.includes(join(checkout, ".claude/settings.json")), `a settings hook in a checkout refuses: ${answer.deny}`);
		assert.equal(ran, 0);
		assert.equal(host.asked.length, 0);
	}
	// --- Stale acceptance ----------------------------------------------------------------------------------------------

	{
		const repo = repository(join(scratch, "stale"), { remotes: { origin: "git@github.com:Stale/Repo.git" } });
		const host = createNodeHost({ cwd: repo, env: { HOME: home }, answers: ["Refuse"] });
		const stale = (command, cwd = repo) => publicationStaleRefusal(host, command, cwd, false);
		assert.equal(await stale("git push origin feature"), undefined, "no acceptance: nothing to be stale");

		await accept(repo);
		assert.equal(await stale("git push origin feature"), undefined, "a current acceptance passes");
		writeFileSync(join(repo, "app.txt"), "v2\n");
		assert.equal(await stale("git push origin feature"), staleSentence("git push", repo));

		const hooked = await call(host, "git push origin feature");
		assert.deepEqual(hooked.answer, { deny: staleSentence("git push", repo) });
		assert.equal(hooked.ran, 0);
		assert.equal(host.asked.length, 0, "a stale refusal raises no dialog");

		const create = `cd ${repo} && gh api repos/{owner}/{repo}/pulls -X POST -f title=t -f head=b -f base=main`;
		assert.equal(await stale(create, plain), staleSentence("gh api pull-request create", repo));
		assert.equal(await stale("gh api -X PUT repos/Stale/Repo/pulls/7/merge"), staleSentence("gh api pull-request merge", repo));
		assert.equal(await stale("gh api repos/Stale/Repo/pulls"), undefined, "a GET is no target");
		assert.equal(await stale("gh api -X PUT repos/z/z/pulls/7/merge"), undefined, "a slug no checkout carries is not judged");

		await accept(repo);
		const again = await call(host, "git push origin feature");
		assert.deepEqual(again.answer, { deny: REFUSED }, "after a new acceptance the push reaches the dialog");
		assert.equal(host.asked.length, 1);
	}

	{
		const cwd = join(scratch, "cloud-stale");
		const checkout = repository(join(cwd, "o/r"));
		await accept(checkout);
		writeFileSync(join(checkout, "app.txt"), "v2\n");
		const host = createNodeHost({ cwd, env: { HOME: home, CLAUDE_CODE_REMOTE: "true" } });
		assert.equal(
			await publicationStaleRefusal(host, "git push origin feature", cwd, true),
			staleSentence("git push", checkout),
			"in the cloud a push the guard cannot place is judged against every checkout",
		);
		assert.equal(await publicationStaleRefusal(host, "git push origin feature", cwd, false), undefined, "locally it is skipped, as OMP does");
		const hooked = await call(host, "git push origin feature");
		assert.deepEqual(hooked.answer, { deny: staleSentence("git push", checkout) });
		const local = createNodeHost({ cwd, env: { HOME: home }, answers: ["Refuse"] });
		assert.deepEqual((await call(local, "git push origin feature")).answer, { deny: REFUSED });
		assert.equal(local.asked.length, 1);
	}

	// --- Cloud delivery exemption --------------------------------------------------------------------------------------

	const cloudCheckout = (name, options = {}) => {
		const cwd = join(scratch, name);
		const checkout = repository(join(cwd, "o/r"), {
			branch: "claude/x",
			remotes: { origin: "http://local_proxy@127.0.0.1:9/git/O/R" },
			defaults: { origin: "main" },
			...options,
		});
		const host = createNodeHost({ cwd, env: { HOME: home, CLAUDE_CODE_REMOTE: "true" }, answers: ["Refuse", "Refuse", "Refuse"] });
		return { cwd, checkout, host };
	};
	const BODY = '"first line\nsecond line"';
	const PLACEHOLDER = "repos/{owner}/{repo}/pulls";
	const draft = (checkout, endpoint = "repos/O/R/pulls", fields = "-f head=claude/x -F draft=true") =>
		`cd ${checkout} && gh api ${endpoint} -X POST -f title=T -f body=${BODY} -f base=main ${fields}`;

	{
		const { cwd, checkout, host } = cloudCheckout("cloud");
		const state = new Map();
		assert.deepEqual(await sessionCheckout(host, state, checkout, cwd), {
			root: checkout,
			branch: "claude/x",
			remotes: [{ name: "origin", pushUrls: ["http://local_proxy@127.0.0.1:9/git/O/R"], defaultBranch: "main" }],
		});
		assert.equal(await sessionCheckout(createNodeHost({ cwd, env: { HOME: home } }), new Map(), checkout, cwd), undefined, "cloud only");

		const hook = toolCallHook();
		for (const command of [
			`cd ${checkout} && git push -u origin claude/x`,
			draft(checkout),
			draft(checkout, "/repos/o/r/pulls"),
		]) {
			const { answer, ran } = await call(host, command, hook);
			assert.deepEqual(answer, { result: "ran" }, `exempt: ${command}`);
			assert.equal(ran, 1);
		}
		assert.equal(host.asked.length, 0, "a delivery asks nothing");

		const exempt = (command) => exemptDelivery(host, state, command, cwd);
		for (const command of [
			`cd ${checkout} && git push`,
			`cd ${checkout} && git push origin main`,
			`cd ${checkout} && git push --force origin claude/x`,
			`cd ${checkout} && git push origin claude/x:main`,
			`cd ${checkout} && git push origin +claude/x`,
			`cd ${checkout} && git push origin HEAD`,
			`cd ${checkout} && git push -u upstream claude/x`,
			"cd o/r && git push -u origin claude/x",
			"git push -u origin claude/x",
			`cd ${checkout} && git push -u origin claude/x; true`,
			`cd ${checkout} && GIT_TRACE=1 git push -u origin claude/x`,
			draft(checkout, PLACEHOLDER),
			draft(checkout, undefined, "-f head=claude/x -f draft=true"),
			draft(checkout, undefined, "-f head=claude/x"),
			draft(checkout, undefined, "-f head=other -F draft=true"),
			draft(checkout, undefined, "-f head=claude/x -F draft=true -H X:y"),
			draft(checkout, undefined, "-f head=claude/x -F draft=true --input f"),
			draft(checkout, undefined, "-f head=claude/x -F draft=true -F body=@.env"),
			draft(checkout, undefined, "-f head=claude/x -F draft=true -F draft=true"),
			draft(checkout, "repos/z/z/pulls"),
		]) {
			assert.equal(await exempt(command), false, `asks: ${command}`);
		}

		git(checkout, "switch", "-q", "-c", "other");
		assert.equal(await exempt(`cd ${checkout} && git push -u origin claude/x`), false, "the checkout left the session branch");
		assert.equal(await exempt(`cd ${checkout} && git push -u origin other`), false, "the recorded session branch does not move");
		git(checkout, "switch", "-q", "claude/x");
		assert.equal(await exempt(`cd ${checkout} && git push -u origin claude/x`), true);
		assert.equal(
			await exemptDelivery(createNodeHost({ cwd, env: { HOME: home } }), new Map(), `cd ${checkout} && git push -u origin claude/x`, cwd),
			false,
			"not in the cloud",
		);
	}

	{
		const { cwd, checkout, host } = cloudCheckout("cloud-default", { branch: undefined });
		const state = new Map();
		assert.equal(await exemptDelivery(host, state, `cd ${checkout} && git push -u origin main`, cwd), false, "a default branch is no delivery");
		assert.equal(state.size, 0, "nothing is recorded on a default branch");
		git(checkout, "switch", "-q", "-c", "claude/x");
		assert.equal(await exemptDelivery(host, state, `cd ${checkout} && git push -u origin claude/x`, cwd), true);
		assert.deepEqual([...state.keys()], [checkout]);
	}

	{
		// `git -C <absolute checkout> push …` is the delivery push the doctrine names, because the host may drop a
		// leading `cd`; a draft pull request without `cd` goes only to a session checkout already recorded by a push.
		const { cwd, checkout, host } = cloudCheckout("cloud-dash-c");
		const nested = repository(join(checkout, "vendor/other"), {
			branch: "claude/x",
			remotes: { origin: "http://local_proxy@127.0.0.1:9/git/O/R" },
		});
		const state = new Map();
		const exempt = (command) => exemptDelivery(host, state, command, cwd);
		const bareDraft = (endpoint = "repos/O/R/pulls", fields = "-f head=claude/x -F draft=true") =>
			`gh api ${endpoint} -X POST -f title=T -f body=${BODY} -f base=main ${fields}`;
		assert.equal(await exempt(bareDraft()), false, "a draft without `cd` before any recorded delivery asks");
		for (const command of [
			`git -C ${nested} push -u origin claude/x`,
			"git -C o/r push -u origin claude/x",
			`git -C ${checkout} push origin claude/x:main`,
			`git -C ${checkout} push origin main`,
			`git -C ${checkout} -c x=y push -u origin claude/x`,
			`git -C ${checkout} push --force origin claude/x`,
			`git -C ${checkout} -C ${checkout} push -u origin claude/x`,
			`git -C ${checkout} push`,
			`git -C ${checkout} push -u origin claude/x; true`,
			`git -C "$HOME" push -u origin claude/x`,
			`cd ${checkout} && git -C ${checkout} push -u origin claude/x`,
		]) {
			assert.equal(await exempt(command), false, `asks: ${command}`);
		}
		assert.equal(state.size, 0, "nothing that asks records a session checkout");

		assert.equal(await exempt(`git -C ${checkout} push -u origin claude/x`), true, "the `git -C` push is exempt");
		assert.deepEqual([...state.keys()], [checkout]);
		assert.equal(await exempt(bareDraft()), true, "a draft without `cd` for the recorded branch and slug is exempt");
		assert.equal(await exempt(bareDraft("/repos/o/r/pulls")), true);
		for (const command of [
			bareDraft("repos/Other/Repo/pulls"),
			bareDraft(PLACEHOLDER),
			bareDraft(undefined, "-f head=claude/y -F draft=true"),
			bareDraft(undefined, "-f head=claude/x"),
			bareDraft(undefined, "-f head=claude/x -F draft=true -H X:y"),
		]) {
			assert.equal(await exempt(command), false, `asks: ${command}`);
		}
		git(checkout, "remote", "set-url", "origin", "http://local_proxy@127.0.0.1:9/git/Other/Repo");
		assert.equal(await exempt(bareDraft()), false, "a draft without `cd` asks once the push URL changed");
		assert.equal(await exempt(bareDraft("repos/Other/Repo/pulls")), false);
	}

	{
		const { cwd, checkout, host } = cloudCheckout("cloud-no-default", { defaults: {} });
		assert.equal(await exemptDelivery(host, new Map(), `cd ${checkout} && git push -u origin claude/x`, cwd), true, "no local default is needed");
	}

	{
		const { checkout, host } = cloudCheckout("cloud-order");
		const hook = toolCallHook();
		const first = await call(host, `cd ${checkout} && git push origin HEAD:refs/heads/other`, hook);
		assert.deepEqual(first.answer, { deny: REFUSED });
		assert.equal(host.asked.length, 1);
		git(checkout, "switch", "-q", "-c", "claude/y");
		const second = await call(host, `cd ${checkout} && git push -u origin claude/y`, hook);
		assert.deepEqual(second.answer, { result: "ran" }, "the earlier publication fixed no session branch");
		assert.equal(host.asked.length, 1);
	}

	// --- The push target since capture ---------------------------------------------------------------------------------

	{
		const OTHER = "http://local_proxy@127.0.0.1:9/git/Other/Repo";
		const PROXY = "http://local_proxy@127.0.0.1:9/git/O/R";
		const push = (checkout, remote = "origin") => `cd ${checkout} && git push -u ${remote} claude/x`;
		const literal = (checkout) => draft(checkout);
		// [what changed after capture, the change, the command that must now ask]
		const cases = [
			["remote.origin.push", (c) => git(c, "config", "remote.origin.push", "refs/heads/claude/x:refs/heads/main"), push],
			["remote.origin.pushurl", (c) => git(c, "config", "remote.origin.pushurl", OTHER), push],
			["remote set-url", (c) => git(c, "remote", "set-url", "origin", OTHER), push],
			["url.*.pushInsteadOf", (c) => git(c, "config", `url.${OTHER}.pushInsteadOf`, PROXY), push],
			["url.*.insteadOf", (c) => git(c, "config", `url.${OTHER}.insteadOf`, PROXY), push],
			["config --add remote.origin.url", (c) => git(c, "config", "--add", "remote.origin.url", OTHER), push],
			["remote set-url --add", (c) => git(c, "remote", "set-url", "--add", "origin", OTHER), push],
			["remote.origin.pushurl, literal draft", (c) => git(c, "config", "remote.origin.pushurl", OTHER), literal],
			["upstream added, placeholder draft", (c) => git(c, "remote", "add", "upstream", OTHER), (c) => draft(c, PLACEHOLDER)],
		];
		const wrong = [];
		for (const [label, change, command] of cases) {
			const { cwd, checkout, host } = cloudCheckout(`cloud-target-${wrong.length}-${label.replace(/[^a-z]+/giu, "-")}`);
			const state = new Map();
			assert.equal(await exemptDelivery(host, state, push(checkout), cwd), true, `${label}: the push is exempt before the change`);
			change(checkout);
			if ((await exemptDelivery(host, state, command(checkout), cwd)) !== false) wrong.push(label);
		}

		{
			const { cwd, checkout, host } = cloudCheckout("cloud-target-unchanged");
			const state = new Map();
			assert.equal(await exemptDelivery(host, state, push(checkout), cwd), true);
			assert.equal(await exemptDelivery(host, state, literal(checkout), cwd), true, "the literal session slug is exempt while nothing changed");
			assert.equal(await exemptDelivery(host, state, draft(checkout, "repos/Other/Repo/pulls"), cwd), false, "another repository's slug asks");
		}

		{
			// Captured with two remotes: neither is the session remote, so neither delivery is exempt.
			const { cwd, checkout, host } = cloudCheckout("cloud-target-two-remotes", {
				remotes: { origin: PROXY, upstream: OTHER },
				defaults: { origin: "main", upstream: "main" },
			});
			const state = new Map();
			for (const [label, command] of [
				["two remotes: push to origin", push(checkout)],
				["two remotes: push to upstream", push(checkout, "upstream")],
				["two remotes: literal origin draft", literal(checkout)],
				["two remotes: literal upstream draft", draft(checkout, "repos/Other/Repo/pulls")],
			]) {
				if ((await exemptDelivery(host, state, command, cwd)) !== false) wrong.push(label);
			}
		}

		{
			// A remote that already had two URLs at capture pushes to both: neither delivery is exempt.
			const { cwd, checkout, host } = cloudCheckout("cloud-target-two-urls");
			git(checkout, "remote", "set-url", "--add", "origin", OTHER);
			const state = new Map();
			if ((await exemptDelivery(host, state, push(checkout), cwd)) !== false) wrong.push("two URLs at capture: push");
			if ((await exemptDelivery(host, state, literal(checkout), cwd)) !== false) wrong.push("two URLs at capture: literal draft");
		}

		{
			// A git check that fails reads as a changed target: the delivery asks, it never runs unasked.
			const { cwd, checkout } = cloudCheckout("cloud-target-git-fails");
			const failing = createNodeHost({
				cwd,
				env: { HOME: home, CLAUDE_CODE_REMOTE: "true" },
				members: {
					run: async (argv, init) =>
						argv[0] === "git" && argv[1] === "config"
							? { exitCode: 128, stdout: "", stderr: "fatal: broken", isTruncated: false }
							: await createNodeHost().run(argv, init),
				},
			});
			if ((await exemptDelivery(failing, new Map(), push(checkout), cwd)) !== false) wrong.push("a failing git config");
		}
		assert.deepEqual(wrong, [], "each of these deliveries asks");
	}

	// --- The G2 cloud layout -------------------------------------------------------------------------------------------

	{
		// As the live cloud session has it: the session cwd is the checkout, the clone has no refs/remotes/origin/HEAD,
		// the global git config rewrites GitHub SSH URLs to HTTPS, and the guard's git reaches no remote: any `git`
		// that would talk to one rejects, as a mod's `$.process.run` did in the live session.
		const G2_GLOBAL = '[url "https://github.com/"]\n\tinsteadOf = git@github.com:\n\tinsteadOf = ssh://git@github.com/\n';
		writeFileSync(process.env.GIT_CONFIG_GLOBAL, G2_GLOBAL);
		const NETWORK = new Set(["ls-remote", "fetch", "pull"]);
		const offline = {
			run: async (argv, init) => {
				if (argv[0] === "git" && (NETWORK.has(argv[1]) || (argv[1] === "remote" && argv[2] === "show"))) {
					throw new Error(`the guard's ${argv.join(" ")} reached no remote`);
				}
				return await createNodeHost().run(argv, init);
			},
		};
		const g2Checkout = (name, { branch = "claude/x" } = {}) => {
			const base = join(scratch, name);
			const checkout = repository(join(base, "flow-web-probe"));
			const bare = join(base, "remote.git");
			git(base, "clone", "-q", "--bare", checkout, bare);
			git(checkout, "remote", "add", "origin", bare);
			if (branch !== "main") git(checkout, "switch", "-q", "-c", branch);
			const host = createNodeHost({
				cwd: checkout,
				env: { HOME: home, CLAUDE_CODE_REMOTE: "true" },
				answers: ["Refuse", "Refuse", "Refuse"],
				members: offline,
			});
			return { checkout, bare, host };
		};
		const push = (checkout, branch = "claude/x") => `cd ${checkout} && git push -u origin ${branch}`;
		try {
			assert.equal(git(scratch, "config", "--global", "--get-regexp", "^url\\.").split("\n").filter(Boolean).length, 2);

			{
				const { checkout, bare, host } = g2Checkout("g2");
				const hook = toolCallHook();
				const { answer, ran } = await call(host, push(checkout), hook);
				assert.deepEqual(answer, { result: "ran" }, "G2: exempt from the checkout as session cwd");
				assert.equal(ran, 1);
				assert.equal(host.asked.length, 0);
				const state = new Map();
				assert.deepEqual(await sessionCheckout(host, state, checkout, checkout), {
					root: checkout,
					branch: "claude/x",
					remotes: [{ name: "origin", pushUrls: [bare] }],
				});
				git(checkout, "config", `url.http://local_proxy@127.0.0.1:9/git/Other/Repo.insteadOf`, bare);
				assert.equal(await exemptDelivery(host, state, push(checkout), checkout), false, "G2: an insteadOf added after capture asks");
			}

			{
				// The Bash tool keeps its own cwd, which the guard cannot see: after `cd vendor/other` a bare push runs
				// there, in another repository on the same branch, so without the leading `cd` the push asks.
				const { checkout, host } = g2Checkout("g2-nested");
				repository(join(checkout, "vendor/other"), { branch: "claude/x", remotes: { origin: join(scratch, "elsewhere.git") } });
				const state = new Map();
				assert.equal(await exemptDelivery(host, state, "git push -u origin claude/x", checkout), false, "G2: a push without `cd` asks");
				assert.equal(await exemptDelivery(host, state, push(checkout), checkout), true);
				assert.equal(await exemptDelivery(host, state, "git push -u origin claude/x", checkout), false, "G2: still asks after capture");
			}

			{
				const { checkout, host } = g2Checkout("g2-dash-c");
				const { answer, ran } = await call(host, `git -C ${checkout} push -u origin claude/x`);
				assert.deepEqual(answer, { result: "ran" }, "G2: the `git -C` push is exempt");
				assert.equal(ran, 1);
				assert.equal(host.asked.length, 0);
			}

			{
				const { checkout, bare, host } = g2Checkout("g2-unreachable");
				rmSync(bare, { recursive: true, force: true });
				assert.equal(await exemptDelivery(host, new Map(), push(checkout), checkout), true, "G2: the exemption needs no remote");
			}

			{
				const { checkout, host } = g2Checkout("g2-feature", { branch: "feature/x" });
				const state = new Map();
				assert.equal(await exemptDelivery(host, state, push(checkout, "feature/x"), checkout), false, "G2: a non-claude/ branch asks");
				assert.equal(state.size, 0, "G2: nothing is recorded on a non-claude/ branch");
				git(checkout, "switch", "-q", "-c", "claude/x");
				assert.equal(await exemptDelivery(host, state, push(checkout), checkout), true, "G2: a later claude/ branch is the session's");
			}

			{
				const { checkout, host } = g2Checkout("g2-main", { branch: "main" });
				const state = new Map();
				assert.equal(await exemptDelivery(host, state, push(checkout, "main"), checkout), false, "G2: a push to main asks");
				assert.equal(state.size, 0);
			}

			{
				const { checkout, host } = g2Checkout("g2-local-default");
				git(checkout, "update-ref", "refs/remotes/origin/claude/x", "HEAD");
				git(checkout, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/claude/x");
				const state = new Map();
				assert.equal(await exemptDelivery(host, state, push(checkout), checkout), false, "G2: a claude/ branch that is the local default asks");
				assert.equal(state.size, 0);
			}
		} finally {
			writeFileSync(process.env.GIT_CONFIG_GLOBAL, "");
		}
	}

	{
		const { checkout, host } = cloudCheckout("cloud-exempt-stale");
		await accept(checkout);
		writeFileSync(join(checkout, "app.txt"), "v2\n");
		const { answer, ran } = await call(host, `cd ${checkout} && git push -u origin claude/x`);
		assert.deepEqual(answer, { deny: staleSentence("git push", checkout) }, "the exemption never skips the stale refusal");
		assert.equal(ran, 0);
	}
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

console.log("ok: claude-code publication");
