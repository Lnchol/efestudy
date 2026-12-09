---
name: webapp-testing
description: Efes browser QA advisor for acceptance checks on a running web interface. Use when selected for the browser evidence phase.
---

# Web Application Testing

Use the assigned acceptance checks against the local app or another authorized target. Read [browser QA guidance](references/upstream-guidance.md) once when starting the QA pass. Prefer the project's existing browser runner. Use an available native browser tool or the project's Playwright setup if the runner does not cover the flow.

For each check, record the target, browser and viewport, expected assertion, observed result, and relevant screenshot or browser log location. Report unavailable checks with the specific blocker and any source-only observations labeled as such. Send the evidence to the lead. Reuse it in the final design review when the Chief is selected.

If the current client denies browser startup or IPC, record the failure once. Use authorized browser evidence supplied by the lead when available and distinguish it from checks run in this session.
