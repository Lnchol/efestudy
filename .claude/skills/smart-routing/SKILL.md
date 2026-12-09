---
name: smart-routing
description: Main EFES task solver: Head Ants coordinates up to 2 Ants with live client model/effort verification, scoped read-only lightweight tiering, and design, video, browser QA, and eligible Founder advisors.
---

# Smart routing

When selecting advisors, read only the `profile` of `docs/efes/manifest.json` if present. Skip a role whose `skill:<role>` ID is in `excludedComponents` or `policyExcludedComponents`, including cached or global copies. Report selected roles that are unavailable.

## Design and validation

Use this section for substantial UI work, explicit design review, a video deliverable, or browser-based QA. Small styling changes, ordinary CSS animations, backend work, and unrelated tasks continue directly or through the normal delegation route. An explicit browser QA deliverable still applies to a small change.

Open [design-routes.json](design-routes.json) first. Match each role when every fact in any of its clauses is true. Treat absent facts as false. List the selected roles before starting, then open each selected SKILL.md at the start of its phase. Record any selected entry that is unavailable.

- **materialUi** asks to create or materially change an interface, primary interaction flow, or visual system. Adding a major user-facing control and its states can qualify even in one file. **materialReview** asks for a substantial design review or a UI bug that requires a material design decision.
- **video** calls for a programmatic video, composition, or motion graphic. **brandDirection** means the video needs a visual direction decision.
- **browserQa** calls for web interaction testing or a browser bug reproduction. **runnableWebUi** means a supported web target can be exercised. Recheck availability after implementation.

Use the bundled role paths from the active native skill layout. Reuse an already available upstream skill only when its reviewed revision and compatibility can be confirmed. When multiple copies are discoverable, bind the chosen path once. Preserve project-defined guidance. If a selected role cannot be trusted or loaded, finish feasible work with project tools and record the missing guidance or evidence.

- The [Design Chief](../design-chief/SKILL.md) owns design direction and review. For a material UI change or open video direction, share one brief with enough detail to align the work. Pass requirements, accessibility checks, paths, and available evidence to the relevant advisors.
- [Frontend Design](../frontend-design/SKILL.md) guides implementation. [Remotion](../remotion-best-practices/SKILL.md) owns the video guidance. Read the upstream guidance needed to meet the brief and resolve material design questions.
- [Web App Testing](../webapp-testing/SKILL.md) verifies a runnable web target. Reuse its reproduction steps, screenshots, and assertions in the Chief's review. If the browser or target is unavailable, state which checks remain unverified.

Apply these roles inline by default. Prioritize clarity, accessibility, and professional finish against the agreed brief. Use product requirements and accessibility to resolve stylistic trade-offs. Judge hierarchy, copy, consistency, and important interaction states on the rendered surface when available. Resolve material issues and recheck the affected states until the work meets the agreed quality bar or a concrete blocker remains.

If distinct ownership or a fresh review materially helps, Head Ants may delegate through `## Head Ants & Ants (main EFES task solver)` below, keeping advisors inline by default, within the 2-Ant cap, never nested, and never using the lightweight read-only tier for material design direction or review. Workers receive their phase, brief, and evidence and do not delegate further.

## Product and Founder advisory

Use [founder-routes.json](founder-routes.json) only for product strategy, feature prioritization, customer experience, onboarding, pricing hypotheses, positioning, launch readiness, market research, or product milestone/feedback review. Routine bug fixes, internal refactors, dependency updates, and unrelated technical work skip this route completely.

- Read `docs/memory/project.json` to determine `eligibleProject`: true only when `intent` is `commercial_product` or `external_user_product` and `founder.enabled` is not `false`. Default off for `personal_internal`, `unknown`, or a missing file. Never infer eligibility from a UI, repository visibility, or stack. Ask only when eligibility materially affects the task.
- For a manifest profile with `wiring: codex-v1`, use Founder only when the project intent is `commercial_product` and the manifest's `founderEnabled` is `true`. A one-off request must still pass this profile gate.
- An explicit user request sets `explicitOptIn` for one scoped analysis without changing `docs/memory/project.json`. Respect explicit opt-out (`explicitOptOut` or `founder.enabled: false`).
- When selected, open [Founder](../founder/SKILL.md) and lazy-load only the matching `skills/founder/references/*.md` modules from `founder-routes.json`.
- On mixed UI and product tasks, `founder` advises product value and user-journey hypotheses, `design-chief` owns design direction and the single visual/UX design review, `webapp-testing` owns observed browser/runtime verification (or records runtime unavailability), and engineering agents own code and validation gates. Do not duplicate design reviews, auto-edit code, or recurse delegation.

## Head Ants & Ants (main EFES task solver)

**Head Ants** (the single top-level session) coordinates **Ants** (workers using EFES's 4 unpinned access roles: `code-explorer`, `fast-task-executor`, `hard-task-specialist`, `validation-runner`) as EFES's main task solver.

### 1. Model-selection ownership lock
- **Owner -> Head Ants only:** The owner chooses **only** the Head Ants model. Head Ants must run on that exact model (or the exact verified owner-selected session model) and **never auto-upgrade, reroute, or substitute** it. If that exact model cannot be honored by the active client, stop and report the blocker to the owner.
- **Head Ants -> Ants only:** Head Ants alone selects each Ant's model and reasoning effort from the active client's live dispatchable inventory. Never build a parallel model registry, add providers, switch vendors, or ask the owner for worker IDs. If the owner explicitly names an Ant override, honor it only when verified eligible by the active client without changing Head Ants' fixed model.

### 2. Five-stage wave execution loop
1. **Triage:** Keep small, coupled, or overlapping-write work inline on Head Ants. Delegate only substantial independent work (cap: **at most 2 active Ants**, no nested delegation / `max_depth = 1`).
2. **Recon wave (optional):** Dispatch up to 2 read-only `code-explorer` Ants with exact paths and questions when parallel discovery beats inline work. Reuse the task's initial Graphify discovery if present.
3. **Contract freeze:** Head Ants verifies cited `file:line` findings directly in source and freezes interfaces and exclusive file ownership before spawning any write Ant. Never launch a write Ant against an unfrozen contract.
4. **Build wave:** Dispatch at most 2 write Ants with **exclusive file ownership** (never two write Ants on the same file). Tell write workers to preserve other edits.
5. **Verify & integrate:** Run a mandatory **post-Ant scope audit** (`git status --short` or diff path check) after every write Ant finishes, revert or reconcile any out-of-scope edits, independently verify material changes via Head Ants or a read-only `validation-runner` Ant, and integrate.

### 3. Live host-control verification and unified tiering
Before every spawn, replacement, or resume, inspect the active client's live dispatch controls and verify every control the host actually exposes (Codex: model + effort; Claude Code: model + effort/precedence; Antigravity: model tier + workspace mode). Treat saved configs, old sessions, and example names as hints; deprecated, superseded, or unverified models are ineligible. Never fabricate unexposed parameters; when a host exposes model tier without an effort knob, record effort explicitly as `host-default (not exposed)`.

| Assignment | Role & verified active-client settings |
| --- | --- |
| Small, coupled, overlapping-write, or delegation overhead > inline | Stay inline on Head Ants' fixed owner-selected model. |
| Bounded, low-consequence, independent **read-only** work (targeted file reading, fact extraction, chat summarization, straightforward tables/charts, bounded first-pass analysis) | `code-explorer`: verified fast/light eligible tier (illustrative tier examples only: Haiku, Hydrogen, Terra — never hard-coded IDs or cross-provider claims), `low effort` (or medium if needed; `host-default (not exposed)` if the client lacks an effort knob). |
| Bounded independent edits or standard verification | `fast-task-executor` or `validation-runner`: newest eligible general-purpose tier, `high` effort (if effort is unexposed on risky edits, use strongest verified tier or keep inline). |
| Complex reasoning, risky edits, material Design Chief review, or consequential verification | `hard-task-specialist` or `validation-runner`: newest eligible most-capable tier, `high` effort (`xhigh` when supported and both uncertainty and consequence are high) — or keep inline on Head Ants. |

For Design Chief delegation, include the design workflow in the brief when the worker cannot load the local skill. Never let a native role, inherited defaults, or a resumed legacy worker silently pick an unverified model.

### 4. Mandatory failure-mode guardrails
- **Cap & no nesting:** At most 2 active Ants, `max_depth = 1`, exclusive write ownership.
- **Escalation ceiling:** If a lightweight Ant returns uncertain, contradictory, or acceptance-failing output, **escalate** once to Head Ants or a stronger eligible Ant at `high` effort instead of repeating it blindly. Enforce **at most 1 escalation per subtask**; if still failing or uncertain, stop delegating that subtask and finish or report blocked inline on Head Ants.
- **Reported-until-Verified:** Treat every Ant claim as reported until verified. Recon must cite exact `file:line` verified in source before edits; build and validation must include exact command, exit code, and verbatim pass/fail lines, or Head Ants re-checks inline.
- **Post-Ant scope audit:** Verify every write Ant touched only its owned paths before accepting its diff.
- **Advisors inside Ants:** Design Chief, Frontend Design, Remotion, Web App Testing, and Founder run inline in Head Ants by default, or inside an Ant brief without exceeding the 2-Ant cap, without nested spawning, and without routing material design direction/review to the lightweight read-only tier.
- **Graceful fallback:** If no eligible worker combination can be verified and dispatched, or if a handoff fails or times out, log the blocker and complete feasible work inline on Head Ants' fixed model.

### 5. Compact brief and status ledger
- **Narrow brief fields:** `Ant & role | verified model/effort | scope | exact paths/symbols | constraints (no full-transcript dump by default) | single deliverable | acceptance check`.
- **Inline status ledger:** Track active work in Head Ants' turn as `Ant | Role | Owned Scope | Verified Model / Effort | Acceptance | Status | Blocker / Fallback`. Reuse `wrap-session` checkpoints (`docs/memory/checkpoints/<task-slug>.md`) only when pausing mid-task; do not add a shared message board.
