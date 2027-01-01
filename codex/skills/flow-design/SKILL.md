---
name: flow-design
description: Use before substantial planning to reconcile the user's intent with current project reality, resolve material WHAT/WHY decisions, and write the approved governing contract; tiny work may skip it.
---

# Flow design

Resolve and record the **what/why** before implementation.

## When this is warranted

- Use this skill before substantial work enters planning. The start can be a new request, an existing project, an internal brainstorm or an external handoff.
- Tiny work, limited to 30 hand-written production lines added plus removed across at most three production files, strictly within the exact request and excluding migrations, schema changes, data rewrites and release pipelines, may skip the contract. Examples: a typo, a dependency bump, an obvious one-file bug fix after root cause.
- You may reuse a current, already-approved governing contract while it is materially unchanged.

## Process

1. Explore the relevant project reality first: the instructions, current implementation, tests/contracts, recent history and the `docs/decisions/` records for the area.
   - Inspect broadly in read-only mode.
   - Check each record against current code. Never trust a record you have not checked.
   - Include correction or removal of contradicted records in this unit’s scope.
2. State your reading of the user's intended outcome, important constraints, acceptance boundary and any material forks.
   - Separate facts from assumptions.
   - Do this step even when the input is a detailed brainstorm or external handoff. Imported detail is evidence, not a substitute for a local intent/authority check.
3. Clarify the intention with the user.
   - Ask only questions whose answers materially change behavior, boundaries, architecture, acceptance criteria or scope.
   - Do not manufacture questions when the intended answer is already explicit.
4. Offer alternatives only when genuinely viable alternatives exist. Name your recommendation and trade-offs.
5. Converge on the smallest design that satisfies the requirement. Cover only relevant surfaces: components/boundaries, data/control flow, errors, compatibility and test strategy.
6. Consolidate the settled result into the completed governing contract.
   - It must state, as applicable: intended outcome; in-scope/out-of-scope behavior; material boundaries/interfaces; constraints and invariants; acceptance criteria/proof expectations; settled decisions; intentionally deferred non-goals.
   - Keep consequential implementation HOW out of the contract.
7. Present the completed contract in chat and get explicit user approval of its WHAT/WHY boundary before substantial planning begins.
   - Answers to clarification questions do not themselves approve the resulting completed or materially amended contract.
   - If implementation is obvious, present Plan: NONE with the contract for explicit agreement. Otherwise keep implementation decisions for planning.
   - Stop after presenting the contract. Wait for explicit agreement to the exact revision.
8. After the approval is recorded, keep the forward pointer to `flow-planning`.
   - A material WHAT/boundary/acceptance change later reopens contract approval. Present and approve the amended revision before planning resumes.

## Imported design context

- A validated external planning handoff may contain user-approved design decisions.
- Preserve still-valid settled decisions. Do not re-run brainstorming by ritual.
- Still reconcile those decisions with current project reality and consolidate the locally governing contract before planning.
- Reopen only decisions that are stale, contradicted, materially incomplete or not actually user-approved.

## Durability

For substantial work:

- Write the governing contract to `.flow/contracts/<slug>.md`.
- Record the head it was written against.
- Use `<slug>` as the stable scope.

## Multi-unit work

- Propose a split into units when the scope has parts that could ship separately. Example: a search rework whose indexer, API and UI can each be released alone. The user decides the split.
- After the user agrees, write one parent contract, `.flow/contracts/<parent-slug>.md`, that lists the units and the decisions they share. Present and approve it like any contract (step 7), with scope `<parent-slug>`. Then write one contract per unit that names the parent.
- Take each unit through the normal flow: contract approval, plan approval, execution, integration. Its gate scope is its own slug. Start no unit before the parent is approved. A material parent change reopens approval of every unit not yet integrated.
- When migrating a frozen legacy ledger, verify decisions against source and carry forward only current ones. Propose a decision record and a parent contract for remaining units. No legacy skill is required.

Own the contract directly. Keep WHAT/WHY authority separate from planning.

## Codex working state

Use a stable slug and identify the repository, revision and any unknown local changes. Never invent checkout access. In a local project, keep .flow/ private via .git/info/exclude and check it is ignored and untracked before writing. Otherwise use private artifacts with the same relative layout or show the full text in chat. Preserve unrelated work. Keep secrets out of artifacts. Record the exact approved revision in conversation (SHA-256 when file bytes are available). This is a conversational check. Never claim native OMP enforcement or transfer authorization. For explicit continuation in another session follow the flow-external-session skill and its references/planning-handoff.md, include all declared files and run that skill’s bundled validator before delivery.
