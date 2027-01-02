---
name: flow-debugging
description: Use for bugs, failing tests or CI, crashes, performance regressions and unexpected behavior. Reproduce the problem, trace the first incorrect result and test one hypothesis at a time before proposing a permanent fix.
---

# Flow debugging

## Reproduce and localize

Read the full available error and trace. Identify expected and observed behavior, inputs, environment, revision and reproduction steps. Inspect relevant code, tests, recent changes, dependencies and configuration. Preserve existing work and redact sensitive values.

Reproduce reliably when possible. For intermittent failures, record frequency and conditions. If reproduction is unavailable, gather evidence from existing logs, timings or a minimal diagnostic. Ask only for the missing evidence that would separate plausible causes. Label hypotheses and distinguish supplied observations from checks you ran.

Trace data and control across boundaries to find the first layer where behavior diverges. Use available source search and read the actual caller and callee before trusting a match. Compare independent traces read-only. If delegation is explicitly authorized, use independent scouts where useful and own the diagnosis yourself.

## Compare

Find a working case on the same version. List meaningful differences. Use history or a bisect in an isolated checkout when it would materially narrow a regression.

## Test one hypothesis

State a falsifiable cause, evidence, predicted observation and what would rule it out. Run the smallest discriminating check, changing one variable at a time. If it fails, record what it ruled out before testing the next hypothesis. Avoid stacking speculative fixes.

## Fix and verify

Only offer early containment when the user explicitly requests mitigation. Label it temporary and keep investigating the cause separately.

When the cause is supported, respect the requested scope. For diagnosis alone, report evidence, the smallest correction and a regression proof to run. If implementation is authorized, handle small, unambiguous fixes directly. For substantial changes use flow-design for the approved contract and flow-planning when consequential implementation choices remain. If the implementation is obvious, present Plan: NONE with the contract. A local OMP handoff carries evidence and proposed steps without execution authorization.

1. Run relevant baseline tests and separate existing failures.
2. Add a minimal behavioral regression test or reproducible check at the owning layer. Confirm it fails for the diagnosed reason before editing production behavior.
3. Make the smallest root-cause correction. Re-run the regression check, the original symptom and relevant focused and broader checks. Refactor only while green.
4. Inspect the diff for unrelated changes. Report what was verified, what remains uncertain and any unavailable checks. Never claim a fix from an unrun test.

## Stop and reassess

Return to localization if evidence stops supporting the diagnosis. After three failed permanent fixes, stop before a fourth. Summarize failed attempts, evidence and assumptions that need reconsideration. Revisit the design or escalate for deeper investigation.
