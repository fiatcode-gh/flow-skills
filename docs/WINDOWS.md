# Flow on Windows

## Status

Windows support is CI-tested on `windows-latest` and not yet field-tested on a real machine. The CI job covers:

- the validator;
- the installer tests: install, verify, refusal of foreign links and real files, and the stop when Windows does not allow symlinks;
- with OMP installed on the runner, the checks that need no login: OMP loading its config and Flow skills;
- the `.flow/` exclude guard, run under Git Bash.

CI does not cover the OMP extensions' Node and Bun tests, or interactive sessions with logins. The checks still open are listed at the end of this page.

## Prerequisites

- **Git for Windows.** It is the shell agents run commands in (see the shell rule below). It also gives you `sh`, `sha256sum`, `mktemp`, `awk` and `tar`.
- **PowerShell 7.2 or newer.** The launcher is a `.ps1` script and needs `pwsh`, not Windows PowerShell 5.1.
- **Developer Mode** (Settings > System > For developers), or an elevated shell. Flow links files with real symlinks, and Windows only allows that for administrators or in Developer Mode.
- **Execution policy.** Run once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- **OMP's own Windows install:** `irm https://omp.sh/install.ps1 | iex`.

## Install

Clone the repository, keep it where it is (the links point into it), then run the launcher from PowerShell:

```powershell
.\omp\bin\flow-omp.ps1 install
.\omp\bin\flow-omp.ps1 verify
.\omp\bin\flow-omp.ps1 doctor
```

The launcher follows the same rules as the `sh` installer: it links only, replaces a missing destination or a link it owns, refuses anything else and names it, and never writes credentials or touches a differing real `config.yml`.

**Capturing output.** The launcher writes straight to the console, so output from `.\omp\bin\flow-omp.ps1 verify` called inside a PowerShell session cannot be piped or captured. To capture or filter it, run the launcher in its own `pwsh`: `pwsh -NoProfile -File .\omp\bin\flow-omp.ps1 verify | Select-String FAIL`.

The links go to `%USERPROFILE%\.omp\profiles\<profile>\agent`, and the shared `%USERPROFILE%\.omp\agent\keybindings.yml`. When `omp` is on `PATH` the launcher asks it (`omp --profile <p> config path`).

**When Windows refuses symlinks.** Before it changes anything, `install` tries to create a throwaway link in the temp folder. If Windows says the privilege is missing, it stops with `error: cannot create symlinks: enable Windows Developer Mode (Settings > System > For developers) or run this from an elevated PowerShell; nothing was changed`. Turn on Developer Mode, or open an elevated PowerShell, and run `install` again. Flow never falls back to copies or hard links, because both drift silently when the checkout changes.

**Launcher on `PATH`.** Link the `.ps1` file into a folder on `PATH`. Run this from the clone, or set `$repo` to its path:

```powershell
$bin = "$HOME\.local\bin"; New-Item -ItemType Directory -Force $bin | Out-Null
$repo = (Get-Location).Path   # the flow-skills clone
[IO.File]::CreateSymbolicLink("$bin\flow-omp.ps1", "$repo\omp\bin\flow-omp.ps1")
# then add $bin to your user PATH
```

## The shell rule

Flow's doctrine is POSIX `sh` and stays so: `mktemp -d`, `readlink -f`, `sha256sum` and the `.flow/` exclude guard are all `sh`. On Windows the agent's shell must therefore be Git Bash, never PowerShell and never WSL's `bash.exe`.

In OMP the `bash` tool is an embedded bash on every OS, so nothing needs configuring. OMP also picks Git Bash on its own for services and `!` commands. The `shellPath` setting only overrides that choice.

## Git Bash notes

- `mktemp -d` lands in `%LOCALAPPDATA%\Temp`.
- Paths print as `/c/Users/...` inside Git Bash and `C:\Users\...` outside it.
- `ln -s` in Git Bash copies the file unless `MSYS=winsymlinks:nativestrict` is set. Use the installer for links.
- `readlink -f`, `sha256sum`, `cmp`, `awk` and `tar` are present.
- the `.flow/` exclude guard runs unchanged; CI proves it.
- `.gitattributes` keeps line endings as LF, so the `sh` scripts work in a Windows checkout.

## Tests and CI

Run the whole suite from PowerShell with `pwsh tests/run.ps1`. It checks the PowerShell syntax, runs the validator and the launcher tests, then runs the `flow-exclude` `sh` test under Git Bash.

The `windows` CI job runs on `windows-latest`. It checks out the repository, installs uv and OMP, runs `tests/run.ps1`, then runs `tests/windows-ci-tools.ps1` against the real OMP. Those checks need no login.

The no-symlink-permission scenarios are proven with a privilege drop. `tests/without-symlink-privilege.ps1` removes the symlink privilege from its own process token and runs the installer under it. With Developer Mode on, `install` still succeeds. With Developer Mode switched off in the registry, `install` stops with the message above and the scratch home is untouched. These scenarios need an elevated shell and are skipped otherwise.

Only Linux runs the `sh` installer tests, the OMP extension tests (Node and Bun) and the bash-pattern check against OMP's matcher. The PowerShell launcher tests also run on Linux under `pwsh`.

## Manual checks still open

To do on a real Windows machine:

1. Turn on Developer Mode. Install Git for Windows, PowerShell 7 and OMP.
2. Clone the repository and run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
3. Run `.\omp\bin\flow-omp.ps1 install`, `verify` and `doctor`. Log in with `omp --profile anthropic` and run one Flow turn that uses `mktemp -d` and `sha256sum` in the bash tool.
4. Put the launcher on `PATH` with the recipe above and run `flow-omp.ps1 verify` from another folder.

Record the results on the Flow Skills page, and file upstream issues for anything on the OMP side.
