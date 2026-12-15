#!/usr/bin/env python3
"""Generate the Claude Code plugin (claude-code/) from omp/.

Usage: build-claude-code.py [--check] [--root DIR]

Write mode replaces every generated file and removes extra files under the fully
generated claude-code/skills/ and claude-code/context/. --check writes nothing: it builds in memory, prints
one line per stale, missing, extra or forbidden finding and exits 1 on any.

Bytes in, bytes out (UTF-8, LF); paths are written with "/" so the output is the
same on every OS.
"""

from __future__ import annotations

import argparse
import fnmatch
import re
import sys
from pathlib import Path

SKILLS = (
    "flow-debugging",
    "flow-design",
    "flow-execution",
    "flow-external-session",
    "flow-integrating",
    "flow-planning",
    "flow-review",
    "flow-tdd",
    "ui-design",
)
AGENTS = (
    "flow-acceptance-reviewer",
    "flow-audit-code-health",
    "flow-audit-docs",
    "flow-audit-tests",
    "flow-craft-reviewer",
    "flow-evidence-verifier",
    "flow-implementer",
    "flow-plan-executor",
    "flow-planner",
    "flow-ttc-reviewer",
)
# Lane agents are hand-written frontmatter with no body.
LANES = ("flow-cor-reviewer", "flow-mechanical", "flow-sec-reviewer")
# Directories (relative to claude-code/) that hold nothing but generated files.
GENERATED_DIRS = ("skills/", "context/")
# Always-on rules delivered whole as context files: claude-code/context/<name>.md from omp/rules/<name>.md.
CONTEXT_RULES = ("flow-safety", "flow-evidence", "flow-artifacts")
# omp/AGENTS.md sections carried into context/flow-instructions.md, in this order. The rest is author taste or
# OMP/MCP mechanics with no cloud counterpart.
INSTRUCTION_SECTIONS = ("## OMP / Flow execution", "## Commits", "## Communication")
# The only port-specific doctrine; opens context/flow-instructions.md and is never rewritten.
PREAMBLE = """\
# Flow in Claude Code on the web (fiatcode plugin)

- Skills are `fiatcode:<skill>` and agents `fiatcode:<agent>`. `flow_gate` is the deferred tool `mcp__fiatcode__flow_gate`: load it with `ToolSearch` before its first call. When `ToolSearch` does not find it, this session has no gate: stop, say so, and record no approval by hand.
- The session's working directory can be the parent of the repository checkout (`<owner>/<repo>` under it): give `flow_gate` and every `Flow gate:` block absolute paths inside the checkout.
- Lanes: read-only search → `Explore`; mechanical edits → `fiatcode:flow-mechanical`; correctness review → `fiatcode:flow-cor-reviewer`; security review → `fiatcode:flow-sec-reviewer`.
- `.flow/` lives in this cloud container and is lost when the session is reclaimed. The chat transcript is the durable copy: show each artifact in full in chat before its approval, and after a reclaim rewrite the artifacts from the transcript and approve them again.
- Cloud delivery: pushing this session's branch and opening a draft pull request is the delivery and needs no separate approval. Run them from the checkout root (or as `cd <checkout> && …`) in exactly these forms: `git push -u origin <branch>` and `gh api repos/{owner}/{repo}/pulls -X POST -f title=<title> -f body=<body> -f base=<base> -f head=<branch> -F draft=true` (`{owner}/{repo}` literal or spelled out). Marking it ready for review, merging, publishing a review and commenting on others' pull requests still need explicit approval of the action and its shown text.
"""
_INSTRUCTIONS_HEAD = PREAMBLE + "\n# User instructions\n\n"
# Byte copies; no rewrite may target them and the forbidden scan skips them.
VERBATIM = frozenset(
    {
        "skills/flow-tdd/SKILL.md",
        "skills/ui-design/SKILL.md",
        "skills/flow-external-session/references/planning-handoff.schema.json",
        "skills/flow-external-session/scripts/validate-planning-handoff.py",
    }
)
# Code copied from omp/ is not doctrine and is not scanned.
UNSCANNED_PREFIXES = ("hooks/guard/omp/",)

_SEC_ROUTE = "`flow-sec-reviewer`"

# The fixed, reviewed rewrite list: (path glob relative to claude-code/, old, new), applied in order to every
# occurrence. Each entry follows one row of the mechanics map in the plan; none changes a rule. A rule that
# matches nothing fails the build. Agent rules apply to the body only; the frontmatter is hand-written.
REWRITES: list[tuple[str, str, str]] = [
    # Role tokens: dropped; the agent's frontmatter carries model and effort.
    ("skills/flow-execution/SKILL.md", " (`@execute`)", ""),
    ("context/flow-instructions.md", " (`@execute`)", ""),
    ("context/flow-instructions.md", " (`@task`)", ""),
    ("context/flow-instructions.md", " (`@smol`)", ""),
    ("context/flow-instructions.md", " (`@plan`)", ""),
    ("skills/flow-execution/SKILL.md", " (`@task`)", ""),
    ("skills/flow-execution/SKILL.md", " (`@smol`)", ""),
    ("skills/flow-execution/SKILL.md", " (`@slow`)", ""),
    ("skills/flow-planning/SKILL.md", " (`@plan`)", ""),
    ("agents/flow-plan-executor.md", "`flow-implementer`/`@task`", "`flow-implementer`"),
    # sonic → flow-mechanical; scout → the built-in Explore agent.
    ("*", "`sonic`", "`flow-mechanical`"),
    ("*", "`scout`", "`Explore`"),
    ("*", "read-only scouts when", "read-only `Explore` agents when"),
    ("skills/flow-debugging/SKILL.md", "than a scout fan-out", "than an `Explore` fan-out"),
    # hub: the child returns BLOCKED with its question; Main continues it with SendMessage.
    (
        "skills/flow-execution/SKILL.md",
        "Workers ask you over `hub` only when the answer would change approved behavior, scope, interfaces, data or architecture.\n- Answer within the approved contract only.",
        "Workers return `BLOCKED` with a question only when the answer would change approved behavior, scope, interfaces, data or architecture.\n- Answer with `SendMessage`, within the approved contract only.",
    ),
    (
        "skills/flow-execution/SKILL.md",
        "Use one `hub wait` when you need that result next; never poll with repeated short waits or `hub jobs` snapshots.",
        "Wait for a result only when you need it next; never poll.",
    ),
    (
        "agents/flow-plan-executor.md",
        "message Main through `hub` with concise evidence and stop that affected step. Continue independent assigned work when safe.",
        "stop that affected step, continue independent assigned work when safe, then return `BLOCKED` with concise evidence; Main continues you with `SendMessage`.",
    ),
    (
        "agents/flow-implementer.md",
        "message Main through `hub` with the contradiction, then retain",
        "report the contradiction to Main, then retain",
    ),
    (
        "agents/flow-implementer.md",
        "Tell it to message you through `hub` if implementation judgment is required rather than inventing a contract decision.",
        "Tell it to return `BLOCKED` with its question if implementation judgment is required rather than inventing a contract decision.",
    ),
    (
        "agents/flow-implementer.md",
        (
            "1. send Main a concise `hub` message with the evidence, exact decision needed and your recommendation;\n"
            "2. continue any independent work that remains;\n"
            "3. only await Main when that decision is the sole blocker;\n"
            "4. resume this same unit when Main clarifies within the existing authorization boundary."
        ),
        (
            "1. continue any independent work that remains;\n"
            "2. when that decision is the sole blocker, return `BLOCKED` with the evidence, exact decision needed and your recommendation;\n"
            "3. resume this same unit when Main continues you with `SendMessage` and clarifies within the existing authorization boundary."
        ),
    ),
    # task tool, task agents → the Agent tool, subagents.
    ("skills/flow-execution/SKILL.md", "through a generic `task` agent", "through a generic subagent"),
    ("context/flow-instructions.md", "- Route task agents by agent name or role.", "- Route subagents by agent name."),
    ("skills/flow-external-session/SKILL.md", "Not for normal OMP task agents.", "Not for normal subagents."),
    (
        "skills/flow-external-session/SKILL.md",
        "Normal OMP child agents use task/Agent Hub, not this skill.",
        "Normal subagents use the Agent tool and `SendMessage`, not this skill.",
    ),
    ("skills/flow-external-session/SKILL.md", "its own internal OMP workers", "its own internal subagents"),
    # OMP as the harness name → Claude Code; OMP Plan mode, isolation, Agent Hub and review → their Claude Code
    # counterparts and the plugin's lanes (Vibe has none).
    ("context/flow-instructions.md", "## OMP / Flow execution\n", "## Flow execution\n"),
    (
        "context/flow-instructions.md",
        "- Use OMP's own Plan mode, task-agent lifecycle, isolation, Agent Hub, Vibe, built-in review and security scanning.",
        "- Use Claude Code's own plan mode, subagent lifecycle, the Agent tool's `isolation: \"worktree\"`, `SendMessage`, and the review and security lanes above.",
    ),
    (
        "context/flow-instructions.md",
        "Example: `Do you approve this contract?` OMP sends no todo reminder after a reply that ends with a question to the user.",
        "Example: `Do you approve this contract?`",
    ),
    (
        "context/flow-safety.md",
        "each writer subagent is OMP-isolated;",
        'each writer subagent runs with the Agent tool\'s `isolation: "worktree"`;',
    ),
    ("context/flow-safety.md", "- Use OMP isolation also for", '- Use `isolation: "worktree"` also for'),
    # The always-on context carries the omp/AGENTS.md Commits section.
    ("skills/flow-execution/SKILL.md", "(`AGENTS.md` Commits)", "(Commits in the user instructions)"),
    # todo → Claude Code's task list (TodoWrite), one item per stage.
    (
        "context/flow-instructions.md",
        (
            "- Track substantial Flow work in OMP `todo`, resumed sessions too. `init` one phase per stage left: Contract, Plan, Execution, Acceptance, Integration. "
            'Execution holds `Execute plan` until plan approval, then the plan tasks left: `append` them with `phase: "Execution"` and `rm` `Execute plan`.\n'
            "- Track review work in `todo` too. A PR review gets the phases Review and Publication."
        ),
        (
            "- Track substantial Flow work in Claude Code's task list (`TodoWrite`), resumed sessions too, one item per stage left: Contract, Plan, Execution, Acceptance, Integration. "
            "Execution holds `Execute plan` until plan approval, then is replaced by the plan tasks left.\n"
            "- Track review work in the task list too. A PR review gets the items Review and Publication."
        ),
    ),
    # bash.patterns approval prompts → the plugin guard's publication prompts; eval → a script run through Bash.
    (
        "context/flow-instructions.md",
        "so the configured approval patterns still apply.\n- Never route a push, PR, review, comment or release action through OMP `eval` or another wrapper. That bypasses the approval patterns.",
        "so the plugin guard's publication prompts still apply.\n- Never route a push, PR, review, comment or release action through a script run through Bash or another wrapper. That bypasses the plugin guard's publication prompts.",
    ),
    ("skills/flow-external-session/references/planning-handoff.md", "“hand this to local OMP”", "“hand this to my local session”"),
    (
        "skills/flow-external-session/references/planning-handoff.md",
        "OMP may use it as unvalidated evidence",
        "Claude Code may use it as unvalidated evidence",
    ),
    # gh pr … → the REST form through gh api.
    (
        "skills/flow-integrating/SKILL.md",
        "the governance guard refuses `git push`, `gh pr create` and `gh pr merge` on a stale acceptance",
        "the plugin guard refuses `git push` and a pull request created or merged through `gh api` on a stale acceptance",
    ),
    # bundled reviewer → flow-cor-reviewer; security-reviewer, security_scan → flow-sec-reviewer.
    ("context/flow-safety.md", "`reviewer`, `security-reviewer`,", "`flow-cor-reviewer`, `flow-sec-reviewer`,"),
    (
        "skills/flow-review/SKILL.md",
        "every `reviewer` and `security-reviewer` brief",
        "every `flow-cor-reviewer` and `flow-sec-reviewer` brief",
    ),
    ("skills/flow-review/SKILL.md", "Route COR to bundled `reviewer`,", "Route COR to `flow-cor-reviewer`,"),
    (
        "skills/flow-review/SKILL.md",
        "Route SEC to built-in `security-reviewer`, or to native `security_scan` when a dedicated scan is warranted.",
        f"Route SEC to {_SEC_ROUTE}.",
    ),
    (
        "skills/flow-review/references/audit.md",
        "SEC → built-in `security-reviewer`, or native `security_scan` for a dedicated security engagement when enabled/warranted",
        f"SEC → {_SEC_ROUTE}",
    ),
    (
        "skills/flow-review/references/review-lenses.md",
        "Prefer OMP's security specialist/native security scan rather than",
        f"Prefer the {_SEC_ROUTE} specialist rather than",
    ),
    # skill://<name>/<path> → the fiatcode:<name> skill's <path> file.
    (
        "*",
        "`skill://flow-review/references/review-lenses.md`",
        "`fiatcode:flow-review`'s `references/review-lenses.md`",
    ),
    # OMP's GitHub tool, pr_checkout, pr_push → gh api REST through Bash; author feedback in a fresh clone.
    (
        "skills/flow-review/references/pr-review.md",
        " or `pr_checkout`. Read the PR head through native `pr://` reads, or",
        ". Read the PR head through `gh api` REST reads, or",
    ),
    (
        "skills/flow-review/references/pr-review.md",
        "; prefer OMP's native GitHub/PR surfaces for reads.",
        "; read through `gh api` REST calls.",
    ),
    (
        "skills/flow-review/references/github-operations.md",
        " A native OMP/GitHub operation may own its own managed checkout path; do not relocate or delete tool-owned state merely to fit this convention.",
        "",
    ),
    (
        "skills/flow-review/references/github-operations.md",
        (
            "## Reads on OMP\n\nPrefer OMP-native reads:\n\n"
            "- `pr://<number>` / repo-qualified PR URLs for metadata, comments, and review context;\n"
            "- `pr://<number>/diff`, `/diff/<i>`, or `/diff/all` for changed files/diff;\n"
            "- OMP's `github` tool for repo/file/search when enabled;\n"
            "- the bundled `reviewer` can inspect `gh pr diff <number>` read-only when `gh` is available.\n"
        ),
        (
            "## Reads\n\nRead through `gh api` REST calls:\n\n"
            "- `repos/{owner}/{repo}/pulls/<number>`, its `reviews` and `comments`, and `issues/<number>/comments` for metadata, comments, and review context;\n"
            "- `repos/{owner}/{repo}/pulls/<number>/files` for changed files and their patches;\n"
            "- `repos/{owner}/{repo}/contents/<path>?ref=<sha>` and `search/code` for repo/file/search.\n"
        ),
    ),
    (
        "skills/flow-review/references/github-operations.md",
        (
            "- PR reviewer mode: fetch the head inside a fresh clone under `review_tmp`, never `pr_checkout` (`pr-review.md`).\n"
            "- Author feedback on the user's own PR: prefer OMP's GitHub `pr_checkout` operation, which `pr_push` needs, rather than hand-rolling a user worktree."
        ),
        (
            "- PR reviewer mode: fetch the head inside a fresh clone under `review_tmp` (`pr-review.md`).\n"
            '- Author feedback on the user\'s own PR: work in a fresh clone under `"$review_tmp/clone"`, rather than hand-rolling a user worktree.'
        ),
    ),
    (
        "skills/flow-review/references/github-operations.md",
        "OMP's current GitHub tool does not expose a submit-review operation. After the user approves the exact review draft, use `gh api` to submit the batched review. Do not confuse native read/check-out support with publication permission.",
        "After the user approves the exact review draft, use `gh api` to submit the batched review. Do not confuse read access with publication permission.",
    ),
    # bash.patterns approval prompts → the plugin guard's publication prompts (gh pr/gh issue do not run in the cloud).
    (
        "skills/flow-review/references/github-operations.md",
        "The profile `bash.patterns` prompt on `gh api` calls that carry a request-method or body flag as its own token (`-X`, `--method`, `-f`, `-F`, `--field`, `--raw-field`, `--input`), and on `gh pr create/merge/review/comment/edit/close`, `gh issue comment`, `gh release create`, and `git push`.",
        "The plugin guard's publication prompts ask before `gh api` calls that carry a request-method or body flag as its own token (`-X`, `--method`, `-f`, `-F`, `--field`, `--raw-field`, `--input`), and before `gh release create` and `git push`.",
    ),
    # gh pr …, gh api graphql (and gh repo view, also GraphQL) → gh api REST; thread resolution has no REST form.
    (
        "skills/flow-review/references/author-operations.md",
        (
            "base_repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)\n"
            "account=$(gh api user --jq .login)\n"
            'gh pr view "$pr" --json \\\n'
            "  number,url,title,body,author,baseRefName,baseRefOid,headRefName,headRefOid,\\\n"
            'reviewDecision > "$packet_dir/pr.json"\n'
            'number=$(jq -r .number "$packet_dir/pr.json")\n'
            'head_oid=$(jq -r .headRefOid "$packet_dir/pr.json")\n'
            'test "$(jq -r .author.login "$packet_dir/pr.json")" = "$account"\n'
        ),
        (
            'base_repo=$(gh api "repos/{owner}/{repo}" --jq .full_name)\n'
            "account=$(gh api user --jq .login)\n"
            'gh api "repos/$base_repo/pulls/${pr##*/}" > "$packet_dir/pr.json"\n'
            'number=$(jq -r .number "$packet_dir/pr.json")\n'
            'head_oid=$(jq -r .head.sha "$packet_dir/pr.json")\n'
            'test "$(jq -r .user.login "$packet_dir/pr.json")" = "$account"\n'
        ),
    ),
    (
        "skills/flow-review/references/author-operations.md",
        (
            'gh pr checks "$pr" --json name,state,bucket,description,link,workflow \\\n'
            '  > "$packet_dir/checks.json" || true\n'
            "gh api graphql --paginate --slurp \\\n"
            '  -F owner="${base_repo%/*}" -F name="${base_repo#*/}" -F number="$number" \\\n'
            "  -f query='query($owner:String!,$name:String!,$number:Int!,$endCursor:String) {\n"
            "    repository(owner:$owner,name:$name) { pullRequest(number:$number) {\n"
            "      reviewThreads(first:100,after:$endCursor) {\n"
            "        nodes { id isResolved isOutdated path line\n"
            "          comments(first:100) { nodes { databaseId body author { login } } } }\n"
            "        pageInfo { hasNextPage endCursor }\n"
            "      }\n"
            "    } }\n"
            '  }\' > "$packet_dir/thread-pages.json"\n'
            "jq '[.[] | .data.repository.pullRequest.reviewThreads.nodes[]]' \\\n"
            '  "$packet_dir/thread-pages.json" > "$packet_dir/threads.json"\n'
            "```\n\n"
            "`gh pr checks` exits 8 while checks are pending, which is why the call tolerates\n"
            "a nonzero status; read the state from the file rather than the exit code. Unlike\n"
            "the reviewing workflow, collect all checks, not only required ones. Each thread\n"
            "carries the `id` needed to reply and to resolve."
        ),
        (
            'gh api "repos/$base_repo/commits/$head_oid/check-runs?per_page=100" \\\n'
            '  > "$packet_dir/checks.json"\n'
            "```\n\n"
            "Read each check's `status` and `conclusion` from the file. Unlike the reviewing\n"
            "workflow, collect all checks, not only required ones. Each review comment\n"
            "carries the `id` needed to reply; `in_reply_to_id` groups a thread."
        ),
    ),
    (
        "skills/flow-review/references/author-operations.md",
        "or obsolete — never a clarification or deferred thread.\n",
        ("or obsolete — never a clarification or deferred thread. Resolving has no REST\nform and cannot run in a cloud session.\n"),
    ),
    (
        "skills/flow-review/references/author-operations.md",
        (
            'gh api graphql -f threadId="$thread_id" -f body="$reply_body" \\\n'
            "  -f query='mutation($threadId:ID!,$body:String!) {\n"
            "    addPullRequestReviewThreadReply(\n"
            "      input:{pullRequestReviewThreadId:$threadId, body:$body}\n"
            "    ) { comment { url } }\n"
            "  }'\n"
            'gh api graphql -f threadId="$thread_id" \\\n'
            "  -f query='mutation($threadId:ID!) {\n"
            "    resolveReviewThread(input:{threadId:$threadId}) {\n"
            "      thread { id isResolved }\n"
            "    }\n"
            "  }'\n"
        ),
        ('gh api -X POST "repos/$base_repo/pulls/$number/comments/$comment_id/replies" \\\n  -f body="$reply_body"\n'),
    ),
    (
        "skills/flow-review/references/author-operations.md",
        'gh pr edit "$number" --add-reviewer "$reviewer_login"\n',
        ('gh api -X POST "repos/$base_repo/pulls/$number/requested_reviewers" \\\n  -f "reviewers[]=$reviewer_login"\n'),
    ),
    (
        "skills/flow-review/references/author-operations.md",
        "Verified against GitHub CLI 2.92.0 with live GraphQL schema introspection on\n2026-08-22.\n",
        "The REST forms above are not yet verified in a cloud session.\n",
    ),
    # yield → return its report.
    ("agents/*.md", "Before yielding, return one compact receipt only:", "End by returning one compact receipt only:"),
    ("agents/*.md", "Before yielding, report only:", "End by reporting only:"),
    ("agents/*.md", "Before yielding,", "Before you return,"),
    ("agents/*.md", "before yielding", "before you return"),
    ("agents/flow-implementer.md", "yield BLOCKED", "return BLOCKED"),
    ("agents/flow-evidence-verifier.md", "Yield the receipt", "Return the receipt"),
    # OMP request warnings → Claude Code's context or turn warnings.
    (
        "agents/flow-plan-executor.md",
        "If OMP emits a soft/request-budget warning (including the 200-request warning), finish only the current safe atomic step, record exact proof/state, and yield to Main;",
        "If Claude Code emits a context or turn warning, finish only the current safe atomic step, record exact proof/state, and return your report to Main;",
    ),
    # eval → a script run through Bash.
    (
        "agents/flow-evidence-verifier.md",
        "drive the page with the `browser` helper in `eval`",
        "drive the page with a browser script run through Bash",
    ),
]

# OMP mechanics that must not survive into generated doctrine. The plan's minimum list, then additions.
FORBIDDEN = [
    r"\bOMP\b",
    r"\bomp/",
    r"skill://",
    r"agent://",
    r"local://",
    r"history://",
    r"proc://",
    r"Agent Hub",
    r"`hub`",
    r"@(?:smol|tiny|commit|execute|vision|task|review_aux|default|slow|plan|critical)\b",
    r"`scout`",
    r"\bscouts?\b",
    r"`sonic`",
    r"\bsonic\b",
    r"bundled `reviewer`",
    r"security-reviewer",
    r"security_scan",
    r"`todo`",
    r"autoloadSkills",
    r"pr_checkout",
    r"pr_push",
    r"bash\.patterns",
    r"`eval`",
    r"\bast_edit\b",
    r"\bast_grep\b",
    r"`lsp`",
    r"\byield(?:s|ed|ing)?\b",
    r"\bVibe\b",
    r"formatApprovalDetails",
    r"\btool_call\b",
    r"flow-omp",
    r"\bgh (?:pr|issue) ",
    r"gh api graphql",
    # Additions.
    r"\bYield(?:s|ed|ing)?\b",
    r"\bhub\b",
    r"pr://",
    r"issue://",
    r"gh repo view",
    r"`task` agent",
]
FORBIDDEN_RE = re.compile("|".join(f"(?:{p})" for p in FORBIDDEN))


def split_frontmatter(data: bytes, where: str) -> tuple[bytes, bytes]:
    """Split at the end of the closing frontmatter line: (b'---\\n...\\n---\\n', body)."""
    if not data.startswith(b"---\n"):
        raise BuildError(f"{where}: missing frontmatter")
    end = data.find(b"\n---\n", 3)
    if end < 0:
        raise BuildError(f"{where}: unterminated frontmatter")
    return data[: end + 5], data[end + 5 :]


class BuildError(Exception):
    pass


def agents_section(text: str, heading: str) -> str:
    """One `## ` section of omp/AGENTS.md: from its heading line to the next `## ` heading or EOF."""
    match = re.search(rf"^{re.escape(heading)}\n", text, re.MULTILINE)
    if not match:
        raise BuildError(f"omp/AGENTS.md: missing section {heading!r}")
    end = re.compile(r"^## ", re.MULTILINE).search(text, match.end())
    return text[match.start() : end.start() if end else len(text)]


def build(root: Path) -> tuple[dict[str, bytes], list[str]]:
    """Return (generated files keyed by path relative to claude-code/, error lines)."""
    omp, port = root / "omp", root / "claude-code"
    # path -> (untouched prefix, text the rewrites apply to)
    parts: dict[str, tuple[bytes, str]] = {}
    for skill in SKILLS:
        for src in sorted((omp / "skills" / skill).rglob("*")):
            if not src.is_file():
                continue
            rel = "skills/" + src.relative_to(omp / "skills").as_posix()
            data = src.read_bytes()
            parts[rel] = (data, "") if rel in VERBATIM else (b"", data.decode("utf-8"))
    for agent in AGENTS:
        rel = f"agents/{agent}.md"
        target = port / rel
        if not target.is_file():
            raise BuildError(f"missing: {rel}: write the frontmatter first")
        head, _ = split_frontmatter(target.read_bytes(), f"claude-code/{rel}")
        _, body = split_frontmatter((omp / rel).read_bytes(), f"omp/{rel}")
        parts[rel] = (head, body.decode("utf-8"))
    errors: list[str] = []
    for lane in LANES:
        rel = f"agents/{lane}.md"
        target = port / rel
        if not target.is_file():
            raise BuildError(f"missing: {rel}: write the frontmatter first")
        head, body = split_frontmatter(target.read_bytes(), f"claude-code/{rel}")
        if body:
            errors.append(f"lane: {rel}: must end right after its closing ---")
        parts[rel] = (head, "")
    for rule in CONTEXT_RULES:
        _, body = split_frontmatter((omp / "rules" / f"{rule}.md").read_bytes(), f"omp/rules/{rule}.md")
        parts[f"context/{rule}.md"] = (b"", body.decode("utf-8").lstrip("\n"))
    agents_md = (omp / "AGENTS.md").read_bytes().decode("utf-8")
    sections = "".join(agents_section(agents_md, heading) for heading in INSTRUCTION_SECTIONS)
    parts["context/flow-instructions.md"] = (_INSTRUCTIONS_HEAD.encode("utf-8"), sections.rstrip("\n") + "\n")

    for glob, old, new in REWRITES:
        if glob in VERBATIM:
            errors.append(f"rewrite targets verbatim file: {glob}: {old!r}")
            continue
        used = False
        for rel, (head, text) in parts.items():
            if rel in VERBATIM or not fnmatch.fnmatchcase(rel, glob) or old not in text:
                continue
            parts[rel] = (head, text.replace(old, new))
            used = True
        if not used:
            errors.append(f"unused rewrite: {glob}: {old!r}")

    files = {rel: head + text.encode("utf-8") for rel, (head, text) in sorted(parts.items())}
    for rel, data in files.items():
        if rel in VERBATIM or rel.startswith(UNSCANNED_PREFIXES):
            continue
        for number, line in enumerate(data.decode("utf-8").splitlines(), 1):
            for match in FORBIDDEN_RE.finditer(line):
                errors.append(f"forbidden: {rel}:{number}: {match.group(0)}")
    return files, errors


def existing_generated(port: Path) -> set[str]:
    found: set[str] = set()
    for directory in GENERATED_DIRS:
        base = port / directory
        if base.is_dir():
            found.update(p.relative_to(port).as_posix() for p in base.rglob("*") if p.is_file())
    return found


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare with the committed tree; write nothing")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1], help="repository root")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    port = root / "claude-code"
    try:
        files, errors = build(root)
    except BuildError as exc:
        print(exc)
        return 1
    extra = sorted(existing_generated(port) - files.keys())
    if args.check:
        for rel, data in files.items():
            path = port / rel
            if not path.is_file():
                errors.append(f"missing: {rel}")
            elif path.read_bytes() != data:
                errors.append(f"stale: {rel}")
        errors.extend(f"extra: {rel}" for rel in extra)
    if errors:
        print("\n".join(errors))
        return 1
    if args.check:
        return 0
    for rel, data in files.items():
        path = port / rel
        if path.is_file() and path.read_bytes() == data:
            continue
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    for rel in extra:
        path = port / rel
        path.unlink()
        for parent in path.parents:
            if parent == port or any(parent.iterdir()):
                break
            parent.rmdir()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
