# Flow 1.2.0 Windows checks on a real machine

Windows support shipped in `1.2.0` (2026-11-03) on CI proof only. Run these on a real Windows machine.

- [ ] 1. Turn on Developer Mode (Settings > System > For developers). Install Git for Windows, PowerShell 7 and OMP (`irm https://omp.sh/install.ps1 | iex`).
- [ ] 2. `git clone` flow-skills; `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
- [ ] 3. `.\omp\bin\flow-omp.ps1 install`, `verify`, `doctor`. Log in with `omp --profile anthropic` and run one Flow turn that runs `mktemp -d` and `sha256sum` in the bash tool.
- [ ] 4. Launcher on PATH: `[IO.File]::CreateSymbolicLink("$HOME\.local\bin\flow-omp.ps1", "<checkout>\omp\bin\flow-omp.ps1")`, add the PATH entry, then run `flow-omp.ps1 verify` from another folder.

Record the results on the Flow Skills page, and file upstream issues for anything on the OMP side.
