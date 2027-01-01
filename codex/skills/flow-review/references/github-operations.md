# GitHub operations

Use the connected GitHub tools for current account, repository, PR, discussion, checks and files at the pinned revision. Confirm the authenticated account is the PR author before author operations. Otherwise use reviewer mode. Never expose credentials. If identity, required checks, branch state or changed files cannot be confirmed, identify the specific gaps. Do not infer a green check or complete coverage from missing data. Compare the merge base to the exact head and inspect surrounding code. Check pagination and truncation.

Collect inline and general comments, thread state, check evidence and relevant commit IDs separately. Preserve contributor work. Never reset or force-push. Show the exact draft, targets and actions in chat and wait for explicit approval. Refresh the head and thread state immediately before writing. Rebuild and seek fresh approval on drift. If a required action is unavailable, leave a draft and report what remains. Check partial writes before retrying.

## Temporary workspace

When Flow itself needs review scratch state that spans commands, create one unique root and reuse the exact returned path for the whole review round:

```bash
review_tmp=$(mktemp -d "${TMPDIR:-/tmp}/flow-review.XXXXXX")
printf '%s\n' "$review_tmp"
```

Put Flow-created packets, payloads, generated context and clones beneath that root, for example `"$review_tmp/packet"`, `"$review_tmp/review.json"` and `"$review_tmp/clone"`. A disposable worktree such as `"$review_tmp/worktree"` is for author feedback on the user's own PR only. Never invent fixed paths such as `/tmp/pr620`, `/tmp/review-pr`, or another predictable top-level `/tmp/<name>` directory. A native GitHub operation may own its own managed checkout path; do not relocate or delete tool-owned state merely to fit this convention.

In author feedback, if a registered Git worktree lives under `review_tmp`, remove it with `git worktree remove` before deleting the root. At round completion or safe abort, delete only the exact Flow-created root after its owned worktrees are gone:

```bash
rm -rf -- "${review_tmp:?review_tmp not set}"
```
