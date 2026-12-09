# Impeccable review excerpts

Choose the checks that fit the surface and evidence. Apply the project's platform and accessibility requirements. Use the supplied evidence to support individual findings and severity.

Efes selected these passages from Impeccable. Copyright 2025 Paul Bakaus. [Apache License 2.0](LICENSE.impeccable.txt).

## Critique

> Verbatim excerpt from [skill/reference/critique-rubric.md, lines 43-54](https://github.com/pbakaus/impeccable/blob/be9e2608003a9eb5248ce021c92789c014fd3360/skill/reference/critique-rubric.md#L43-L54). Upstream Git blob `525c60a3ba8b3edbcbcf1fb0de1104eb8168d2cf`.

#### Cognitive Load Checklist

Evaluate the interface against these 8 items:

- [ ] **Single focus**: Can the user complete their primary task without distraction from competing elements?
- [ ] **Chunking**: Is information presented in digestible groups (≤4 items per group)?
- [ ] **Grouping**: Are related items visually grouped together (proximity, borders, shared background)?
- [ ] **Visual hierarchy**: Is it immediately clear what's most important on the screen?
- [ ] **One thing at a time**: Can the user focus on a single decision before moving to the next?
- [ ] **Minimal choices**: Are decisions simplified (≤4 visible options at any decision point)?
- [ ] **Working memory**: Does the user need to remember information from a previous screen to act on the current one?
- [ ] **Progressive disclosure**: Is complexity revealed only when the user needs it?

> Verbatim excerpt from [skill/reference/critique.md, lines 353-364](https://github.com/pbakaus/impeccable/blob/be9e2608003a9eb5248ce021c92789c014fd3360/skill/reference/critique.md#L353-L364). Upstream Git blob `b98ff1d636c7ec5103b42ca84cde221f2a1b06cd`.

#### Issue Severity (P0–P3)

Tag each individual issue found during scoring with a priority level:

| Priority | Name | Description | Action |
|----------|------|-------------|--------|
| **P0** | Blocking | Prevents task completion entirely | Fix immediately; this is a showstopper |
| **P1** | Major | Causes significant difficulty or confusion | Fix before release |
| **P2** | Minor | Annoyance, but workaround exists | Fix in next pass |
| **P3** | Polish | Nice-to-fix, no real user impact | Fix if time permits |

**Tip**: If you're unsure between two levels, ask: "Would a user contact support about this?" If yes, it's at least P1.

## Web accessibility and responsiveness

> Verbatim excerpt from [skill/reference/audit.md, lines 11-20](https://github.com/pbakaus/impeccable/blob/be9e2608003a9eb5248ce021c92789c014fd3360/skill/reference/audit.md#L11-L20). Upstream Git blob `e7e41c04b1c79f8e036fa6784ea2c3e358ed0968`.

### 1. Accessibility (A11y)

**Check for**:
- **Contrast issues**: Text contrast ratios < 4.5:1, or < 3:1 for large text (or 7:1 for AAA)
- **Motion sensitivity**: `prefers-reduced-motion` needs an intentional alternative that preserves state change and hierarchy; flag a global `0.01ms` kill that destroys useful feedback, flashing above threshold, and motion that blocks focus, reading, or task completion
- **Missing ARIA**: Interactive elements without proper roles, labels, or states
- **Keyboard navigation**: Missing focus indicators, illogical tab order, keyboard traps
- **Semantic HTML**: Improper heading hierarchy, missing landmarks, divs instead of buttons
- **Alt text**: Missing or poor image descriptions
- **Form issues**: Inputs without labels, poor error messaging, missing required indicators

> Verbatim excerpt from [skill/reference/audit.md, lines 46-53](https://github.com/pbakaus/impeccable/blob/be9e2608003a9eb5248ce021c92789c014fd3360/skill/reference/audit.md#L46-L53). Upstream Git blob `e7e41c04b1c79f8e036fa6784ea2c3e358ed0968`.

### 4. Responsive Design

**Check for**:
- **Fixed widths**: Hard-coded widths that break on mobile
- **Touch targets**: Interactive elements < 44x44px. WCAG AA (SC 2.5.8) requires at least 24x24 CSS px unless an exception applies: spacing, an equivalent control, inline text, user-agent styling, or an essential size. Spacing passes when a 24 CSS px circle centered on the target's bounding box overlaps no other target and no other undersized target's circle
- **Broken touch interaction**: Custom sliders, drag surfaces, and scrollable control strips whose primary gesture fails under touch, that swallow page scroll or lose the drag to it, or that stay stuck after an interrupted gesture. Code tells: mouse-only handlers, no `touch-action` on a pointer-event drag surface, drag state that nothing clears on cancel, lost capture, or blur. Exercise the gesture when a browser tool can synthesize touch (a rendered viewport proves layout, not the gesture), then say what produced the evidence (emulated viewport, synthesized touch, which engine, physical device) and what stayed untested
- **Horizontal scroll**: Content overflow on narrow viewports
- **Text scaling**: Layouts that break when text size increases

## Polish an accepted direction

> Verbatim excerpt from [skill/reference/polish.md, lines 37-45](https://github.com/pbakaus/impeccable/blob/be9e2608003a9eb5248ce021c92789c014fd3360/skill/reference/polish.md#L37-L45). Upstream Git blob `74e8460aa521542bbfc2ee32398567d6dfbdc775`.

## 3. Triage

Separate functional defects from cosmetic ones and fix in this order:

1. broken or blocked tasks, data loss, misleading state, and inaccessible paths;
2. missing loading, empty, error, success, disabled, and permission states;
3. flow, hierarchy, responsive, and design-system drift;
4. visual and motion inconsistencies;
5. code and asset cleanup.

> Verbatim excerpt from [skill/reference/polish.md, lines 51-76](https://github.com/pbakaus/impeccable/blob/be9e2608003a9eb5248ce021c92789c014fd3360/skill/reference/polish.md#L51-L76). Upstream Git blob `74e8460aa521542bbfc2ee32398567d6dfbdc775`.

### Flow and hierarchy

- Match neighboring mental models, terminology, disclosure, routing, save behavior, and optimistic or pessimistic patterns.
- Make the primary task and current state obvious without flattening every element to equal weight.
- Ensure arrival, transition, empty, and recovery paths connect instead of behaving as isolated screens.

### Layout and type

- Align to the project's grid and spacing scale; fix optical as well as mathematical alignment.
- Group related content tightly and separate distinct groups generously.
- Keep same-role typography consistent; test measure, wrapping, localization expansion, zoom, and font loading.
- Verify every supported viewport rather than correcting only the current screenshot.

### Color, imagery, and icons

- Use semantic tokens and stable color meanings across themes.
- Verify text, control, and focus contrast in every state.
- Keep icon families, stroke/weight, sizing, and optical alignment coherent.
- Prevent image layout shift; use correct aspect ratios, responsive sources, and useful alt text.

### Interaction and state

- Every control needs appropriate default, hover, focus, active, disabled, loading, error, and success behavior.
- Preserve visible keyboard focus, logical tab order, labels, and platform-appropriate touch targets.
- Keep motion coherent, interruptible, and performant. Do not add animation merely to make polish visible.
- Validate long, missing, localized, offline, slow, and permission-limited content where the product can encounter it.
