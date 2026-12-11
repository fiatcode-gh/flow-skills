# Backlog fold (6.1.0)

Work: branch `fix/backlog-fold-6-1-0`, contract `backlog-fold-6-1-0`, 2026-12. Evidence: the tooling defects of the 2026-12-10 audit in `docs/FIELD-TRIALS.md`, and the guard tests (`tests/shell-words.test.mjs`, `tests/flow-credentials-guard.test.mjs`, `tests/flow-governance-guard.test.mjs`, `tests/fixtures/guard-cases.json`).

## Decisions

- **The credentials guard reads `bash` text as shell words.** `omp/lib/shell-words.ts` splits the text into commands and words, through quotes, escapes, heredocs, substitutions and subshells, and the guard reads the scripts of `ssh`, `bash -c` and `eval` in turn. A credentials name counts only as a file argument of a reader, an input redirect, or a `source` that is not quiet or not isolated in a subshell, so jq and yq programs, search patterns, quoted prose and heredoc text stop being refused. Text the lexer cannot read, and recursion past depth 8, fall back to the old text scan, so the guard fails toward refusal. The same lexer finds publications for the governance guard; there is one shell tokenizer.
- **`eval` code is judged by its string literals.** Each literal is a shell command (passed to a shell call, or starting with a command word), a path read by the code on its line, or prose; code outside literals is never a candidate. Prose in a string or a commit message is not a read. Code with an unclosed literal or comment falls back to the old text scan.
- **Every `grep` of a credentials file stays refused, quiet or counting included.** User decision, 2026-12-11: the guard matches `flow-safety`, so `01a21a6a#16` and `01a21749#65` stay refused. The only quiet or counting `grep` exemption is one that reads a CLI's output.
- **Four CLIs that show a stored credential are refused:** `claude mcp get`, `gh auth token`, bare `env` and bare `printenv`. Each stays allowed with its output piped to `| grep -c` or sent to `/dev/null`. A scratch `HOME` exempts only the two CLIs that read their credential under `HOME`, `claude mcp get` and `gh auth token`; `env` and `printenv` print the environment whatever `HOME` is. `printenv NAME` stays allowed.
- **A variable set in the same text counts as its value.** `A=~/.omp/profiles/x/agent/mcp.json; jq . "$A"` is refused as a read of that file (`01a22f0b#25`); a later assignment replaces the earlier one.
- **The refusal says the call was refused before it ran.** The old sentence was the same as the Claude Code port's, so in `01a2174a` Main read OMP's refusal of a port check as the port's own refusal working and recorded it as evidence.
- **`flow_gate` targets the repository that holds the work.** `present` takes an absolute path inside any checkout's `.flow/` and records there; `approve` writes where its presentations live. `accept`, `status` and `clear` act on `repo` when given, else the repository this session recorded the scope in, else the one linked worktree whose record holds the scope, else the session checkout. The dispatch gate reads the repository of the absolute Contract and Plan paths in the Flow gate block. One call targets one repository. Outside git, the error says how to name a repository. Single-checkout output is unchanged.
- **Re-approving an unchanged contract keeps its dependents.** The cascade compares the stored digest, read before the record is overwritten, with the new one; only a changed contract clears the plan, implementation and acceptance records.
- **The governance guard refuses publication on a stale acceptance.** `git push`, `gh pr create` and `gh pr merge` are refused before they run when the repository they target holds acceptances and none matches its current tree; the refusal names the stale scopes and the way out (closure review then `accept`, or `clear` an integrated scope). A repository with no acceptance passes. An unreadable gate state or a failed git call refuses. There is no `--dry-run` exemption: review comes first.
- **Three doctrine edits, each within its byte cap.** `flow-evidence` lets only a review that passed skip a new closure review for a docs-only or test-only edit, and keeps a closure review for a docs-only fix of a CHANGES finding; it shrank 20 bytes. `flow-integrating` drops its own `status` step in favour of the guard that now enforces the stale check for push and PR, keeping `status` for a local merge or deploy; it grew 23 bytes to name the guard. `github-operations.md` keeps worktrees under `review_tmp` for author feedback on the user's own PR; it grew 108 bytes, which closes the reviewer-mode worktree gap a closure review found (N2). A cold small-model check answered each changed file's questions correctly.

## Rejected alternatives

- A shell-parser dependency: the extensions stay dependency-free under Node and Bun.
- Allowing quiet or counting greps on a credentials file: an exit status or a count still reveals content, and `flow-safety` forbids it.
- A prompt instead of a refusal on stale publication: auto-approve modes answer prompts.
- A persisted scope-to-repository map: a second state home; `repo`, absolute paths and worktree discovery cover the cases.
- Comparing the recorded path on re-approval: the contract keys on its digest.
- A `--dry-run` exemption for publication: settled, review comes first.

## Traps

- `flow-evidence` sits 29 bytes under its cap (5091 of 5120), `flow-integrating` 24 (3048 of 3072) and `github-operations.md` 172 (3924 of 4096). The next addition there needs a cut first.
- The OMP profiles load the guards from this checkout, so the running session's credentials guard is the one under edit. Test rows that name a credentials file are written with file tools, never in `bash` or `eval` text.
- `read` refuses a document whose name contains `credentials` with a text extension; Flow artifacts are named without it.
- The repository a session remembers for a scope is lost when OMP restarts: a linked worktree is found again, an independent repository needs `repo` or absolute paths.
