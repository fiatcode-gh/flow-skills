# Author operations for pull request review rounds

Every command is read-only until the approved reply. Run them from the base
repository. Read [`github-operations.md`](github-operations.md) first for remote detection
and authentication.

Set `pr` to the user-supplied pull request URL or number. Set `number` from the
resolved metadata, never by parsing free text. Create/reuse the shared `review_tmp`
root from `github-operations.md`, then keep collected feedback metadata under it:

```bash
packet_dir="$review_tmp/feedback"
mkdir -p "$packet_dir"
```

## Confirm authorship and branch state

The authenticated account must be the pull request author. If it is not, this is
reviewer work: stop and use `flow-review` PR-reviewer mode.

Fetch and compare. Never reset, force-push, or discard local work to resolve a
difference — the author's uncommitted changes exist nowhere else.

```bash
git fetch --prune origin
local_head=$(git rev-parse HEAD)
```

A `local_head` that differs from the GitHub-reported head stops the workflow and
goes to the user.

## GitHub feedback packet

```bash
base_repo=$(gh api "repos/{owner}/{repo}" --jq .full_name)
account=$(gh api user --jq .login)
gh api "repos/$base_repo/pulls/${pr##*/}" > "$packet_dir/pr.json"
number=$(jq -r .number "$packet_dir/pr.json")
head_oid=$(jq -r .head.sha "$packet_dir/pr.json")
test "$(jq -r .user.login "$packet_dir/pr.json")" = "$account"
for resource in reviews comments; do
  gh api --paginate --slurp \
    "repos/$base_repo/pulls/$number/$resource?per_page=100" | jq '[.[][]]' \
    > "$packet_dir/pull-$resource.json"
done
gh api --paginate --slurp \
  "repos/$base_repo/issues/$number/comments?per_page=100" | jq '[.[][]]' \
  > "$packet_dir/issue-comments.json"
gh api "repos/$base_repo/commits/$head_oid/check-runs?per_page=100" \
  > "$packet_dir/checks.json"
```

Read each check's `status` and `conclusion` from the file. Unlike the reviewing
workflow, collect all checks, not only required ones. Each review comment
carries the `id` needed to reply; `in_reply_to_id` groups a thread.

## Re-anchor each finding to the current head

A finding is judged against `head_oid`, never against the commit its review was
written on.

```bash
git diff --find-renames "$review_commit".."$head_oid" -- "$finding_path"
```

An empty diff means the cited code is unchanged and the finding still applies. A
diff that answers the concern makes the finding already addressed. A path absent
at `head_oid` with no successor makes it obsolete. The last two still need a
reply.

## Replying

GitHub has a per-thread reply and a resolution mutation. Reply first, then
resolve only threads that were fixed, accepted as disproved, already addressed,
or obsolete — never a clarification or deferred thread. Resolving has no REST
form and cannot run in a cloud session.

```bash
gh api -X POST "repos/$base_repo/pulls/$number/comments/$comment_id/replies" \
  -f body="$reply_body"
reviewer_login=$(jq -r --arg me "$account" \
  '[.[] | select(.user.login != $me)] | last | .user.login' \
  "$packet_dir/pull-reviews.json")
gh api -X POST "repos/$base_repo/pulls/$number/requested_reviewers" \
  -f "reviewers[]=$reviewer_login"
```

## Before and after posting

Perform the second head check immediately before the first write: re-read the
head from GitHub and compare it with `head_oid`. A mismatch posts nothing and
rebuilds the packet at the new head.

If any write partially succeeds, report exactly what was posted, stop, and never
retry blindly. After the round is reported and any owned Git worktrees are removed,
clean up the shared root using the exact `review_tmp` cleanup from
`github-operations.md`; do not delete an arbitrary parent `/tmp` path.

The REST forms above are not yet verified in a cloud session.
