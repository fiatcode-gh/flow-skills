# Flow for Codex

Before project work read the adjacent context/flow-safety.md, context/flow-evidence.md and context/flow-artifacts.md in full. Resolve skill references from each skill's directory. Preserve the project's own instructions. If required rules cannot be read, stop governed work and report the missing files.

## Profiles

Cloud and local use the same workflow. Both rely on cooperative checks in this release. Never assume hooks, independent agents or approval enforcement are active. Main means the coordinating session. Check role discovery before use. Use explorer for read-only scouting. Delegate from Main only. Child roles cannot grant approvals or start writers. The optional local hook example has no trusted approval channel and denies protected dispatches even when chat approval exists. Delegate only when permitted and available. Otherwise work sequentially in the current session, preserve task boundaries and disclose any missing independent verification. Never represent self-review as independent acceptance. If required independent review is unavailable, stop at that gate and request it.

## Workflow

- Before substantial work use flow-design. For consequential implementation choices use flow-planning after contract approval. For obvious work show the Plan: NONE route with the contract.
- Use node --experimental-strip-types runtime/inspect.ts ROOT tree or ROOT KIND ARTIFACT from this distribution to measure current evidence. Compare it against the approved revision in this session. Show scope, artifact paths and the complete revision for approval. Bind the user's answer to the SHA-256 of the exact contract, plan and task files. Recheck before starting or resuming any worker. Compare the plan body above the final In-scope amendments heading separately. Only permitted amendment log entries preserve approval. Require fresh approval for changed decisions. Never carry authorization between sessions.
- Use flow-execution and flow-tdd for authorized implementation, flow-debugging for failures and ui-design for interfaces. Use flow-review for change and PR review. Record acceptance against the exact reviewed tree, including untracked nonignored work, using a temporary index. Recheck before verification or integration. Stop on missing proof. Use flow-integrating for the user's publication choice. Recheck the target and obtain explicit permission for every remote action.
- For separate sessions use flow-external-session. Use the bundled schema and validator. Validate locally and request local authorization.
- Use notes-worklog for authorized tracking and notes-memory for scoped recall. Use notes-maintenance only for requested historical maintenance. When SilverBullet is unavailable, report skipped notes operations and continue independent engineering work. Do not embed credentials or copy private note content into this distribution.

## Commits

Use Conventional Commits. Run applicable project checks before committing. Never publish without the user's separate approval of the action and exact text.
