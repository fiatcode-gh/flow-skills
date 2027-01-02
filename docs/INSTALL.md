# Install

Clone the repository. The OMP installer links into the clone, so keep it where it is.

```sh
git clone https://github.com/fiatcode-gh/flow-skills.git
cd flow-skills
```

The installer creates symlinks, replaces only a missing file or a link it owns (into this checkout, or into its previous name `omp-stack`), refuses anything else and names it, and never writes credentials. `verify` checks the links; `doctor` checks OMP sees what it should.

## OMP

```sh
./omp/bin/flow-omp install
./omp/bin/flow-omp doctor
omp --profile anthropic        # or openai-codex, commandcode
```

The installer links `AGENTS.md`, `rules/`, `agents/`, `skills/`, `extensions/`, `lib/`, `themes/` and the profile's `config.yml` into each of the three profiles, and `keybindings.yml` into the shared agent directory. `omp/profiles/<name>/config.yml` is the source of truth: OMP's settings screen writes through the link into this repository, so review those edits with `git diff`. An existing real `config.yml` is replaced only when it is identical to the template; otherwise the installer warns and exits non-zero. See [MIGRATION.md](MIGRATION.md).

### MCP servers

OMP keeps MCP servers in each profile's own config. The repository ships only an example, `omp/mcp.example.json`, never a live config, and the installer does not write one, because it holds credentials. Copy the template into each profile (a copy, not a link) and add the Context7 key:

```sh
for p in openai-codex anthropic commandcode; do
  cp omp/mcp.example.json "$(omp --profile "$p" config path)/mcp.json"
done
```

The template configures [`codebase-memory-mcp`](https://github.com/DeusData/codebase-memory-mcp) (code graph lookups), Context7 (library docs) and `silverbullet` (the author's notes space, used by the `notes-*` skills). Without the first two the doctrine falls back to `grep`, `glob` and upstream documentation. Sign in to `silverbullet` once per profile with `omp --profile <name>` (`/mcp reauth silverbullet`) and consent only to the `fiat-codex` space. The author configures ClickUp per work repository as an untracked `<repo>/.omp/mcp.json`; OMP reads project MCP config only from the launch directory.

## Windows

Use the PowerShell launcher, `.\omp\bin\flow-omp.ps1 install`, from PowerShell 7.2 or newer with Git for Windows and Developer Mode. Prerequisites, the launcher on `PATH`, the shell rule and what CI covers: [WINDOWS.md](WINDOWS.md).

## Claude Code on the web

The plugin `fiatcode` brings Flow to Claude Code on the web: the cloud sessions you start from claude.ai. It is built from `omp/` and lives in `claude-code/`; this repository is its marketplace, `flow-skills`.

### Install

1. On claude.ai, open Customize > Plugins (claude.ai/customize/plugins).
2. Select Add > Add marketplace and enter `fiatcode-gh/flow-skills`.
3. Add the plugin `fiatcode` from that marketplace.

The plugin downloads when your next cloud session starts. A session that is already running does not get it. On a Team or Enterprise plan an Owner decides whether members may add their own marketplaces.

### Update and remove

- **Update:** a plugin from a marketplace updates from this repository. To pull the latest now, select Check for updates on the plugins page, or turn on Sync automatically for the marketplace. The new version loads in the next session.
- **Remove the plugin:** open it on the plugins page, open its menu and select Remove.
- **Remove the marketplace:** Add > Manage marketplaces, then Remove beside `flow-skills`. This also removes the plugin.

### What runs where

- **Cloud sessions only.** Local Claude Code (CLI, IDE extensions, desktop app) is not supported, and nothing tests it. On a machine that is not Linux, the guard refuses every gated action: a gated dispatch or resume, `flow_gate` and publications. It also refuses them on a Claude Code older than 2.1.339.
- **Always on.** The Flow rules and the Flow parts of the user instructions are added to every session and every subagent when it starts.
- **`flow_gate`** is the tool `mcp__fiatcode__flow_gate`. Claude Code loads it on demand, so the model finds it with `ToolSearch` first. If it is not found, the session has no gate and Flow stops instead of recording an approval by hand.
- **Paths.** The session's folder is the checkout itself, or the repository is cloned after the session starts under the session's folder (`<owner>/<repo>`). Give `flow_gate` and every `Flow gate:` block absolute paths inside the checkout.

### `.flow/` lives in the transcript

`.flow/` is in the cloud container, and the container is lost when the session is reclaimed. The chat transcript is the durable copy. Flow shows each contract and plan in full in chat before you approve it. After a reclaim, it rewrites the artifacts from the transcript and you approve them again.

### Approvals and publications are dialogs

Every Flow question is a dialog that only you can answer:

- `flow_gate` asks once per approve and once per accept. The dialog names every scope, kind and artifact path it covers.
- A shell command that publishes (`git push`, a `gh api` call that writes, `gh release create` and the rest of OMP's list) asks once per call. The dialog shows the whole command and each part that publishes.

The options are `Approve` and `Refuse`, plus Claude Code's own free-text `Something else`. Only `Approve` goes ahead. `Refuse` or any typed text records nothing and runs nothing. Esc stops the whole turn. No permission mode answers these dialogs for you, Auto included. In Accept edits, Claude Code may show its own Bash prompt after you approve a Flow dialog; that prompt is Claude Code's.

If a settings file the guard can read declares a `PreToolUse` or `PermissionRequest` hook that could answer the dialog, every Flow question is refused and the file is named.

A publication aimed at a repository whose recorded acceptance is stale is refused before anyone is asked.

### Delivery without a dialog

Pushing the session's branch and opening a draft pull request is the delivery, so these two commands skip the dialog. Run them in exactly this form, the push first:

```sh
git -C <absolute checkout> push -u origin <branch>
gh api repos/<owner>/<repo>/pulls -X POST -f title=<title> -f body=<body> -f base=<base> -f head=<branch> -F draft=true
```

`cd <absolute checkout> && git push -u origin <branch>` is the same push. The pull request skips the dialog without a `cd` once a delivery from that checkout has recorded the session branch (see the known misses); before that, only `cd <absolute checkout> && gh api …` does. `<owner>/<repo>` must be spelled out as the repository `origin` pushes to; the `{owner}/{repo}` placeholder asks, because `gh` resolves it from settings the session can change. The branch must be the session's branch: the first `claude/<name>` branch, other than one a local `refs/remotes/origin/HEAD` names, that a delivery is tried from. The checkout must have had exactly one remote then, and its push URL, after any `url.*.insteadOf` or `url.*.pushInsteadOf` rewrite, must be unchanged since (a remote with more than one URL asks), with no `remote.<name>.push` or `remote.<name>.pushurl` setting. Any other push or pull request asks. The stale-acceptance refusal still applies to both. Marking the pull request ready for review, merging, publishing a review and commenting on others' pull requests still need your explicit yes and the shown text.

Pull requests go through `gh api` REST calls: the cloud's GitHub proxy rejects `gh pr …`, `gh issue …` and GraphQL. Known gaps: [CLAUDE-CODE-COMPATIBILITY.md](CLAUDE-CODE-COMPATIBILITY.md).

## Open WebUI

Import `open-webui/system-prompt.md` as a model's system prompt and the other files as prompts. Open WebUI has no shell or checkout, so it covers design, planning, review and handoff to a local harness (`flow-handoff.md`), not execution. See [EXTERNAL-INTEROP.md](EXTERNAL-INTEROP.md).

## Codex preview

Use a separate target checkout with no other Flow installation. From a checked-out Flow release with Python 3.11+, Git, uv and Node 24, substitute the absolute target repository root below. Keep the Flow checkout for verification and removal.

```sh
target=/absolute/path/to/project
uv run python tools/build-codex.py --check
uv run python codex/install.py plan --target "$target" --profile local
uv run python codex/install.py install --target "$target" --profile local
uv run python codex/doctor.py --target "$target" --profile local
```

For Cloud use the same commands with `--profile cloud` in the environment setup, with both checkouts available. Use a clean target and review the file list before installing. Start a fresh task and confirm which skills and agents the host actually loads. Do not publish setup changes as application code. The installer leaves trackable files in the project. Use a dedicated checkout for trials.

Both profiles use cooperative approval checks. No credentials, account changes or enabled hooks are required. An environment that already loads personal Flow skills needs an isolated profile to avoid duplicate names. See [Codex](../codex/README.md) for limitations, tests and removal.
