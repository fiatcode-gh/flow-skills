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

## Open WebUI

Import `open-webui/system-prompt.md` as a model's system prompt and the other files as prompts. Open WebUI has no shell or checkout, so it covers design, planning, review and handoff to a local harness (`flow-handoff.md`), not execution. See [EXTERNAL-INTEROP.md](EXTERNAL-INTEROP.md).
