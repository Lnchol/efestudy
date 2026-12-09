# Frontend implementation guidance

Adapted by Efes from Anthropic's [frontend-design design principles and implementation guidance](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/frontend-design/SKILL.md#L15-L69) under [Apache License 2.0](../LICENSE.txt). This adaptation focuses on implementing an existing brief. The upstream file is Git blob `a5333457c414d20d625f307df945842c0952ecc3`.

- Use real content and terminology from the brief. Give the primary task or most distinctive relevant content the strongest visual emphasis.
- Extend the existing type scale and spacing rhythm deliberately. Use hierarchy, borders, and labels to communicate relationships. Use numbered markers for meaningful sequences.
- Give visual emphasis to the main element. Keep supporting elements quiet. Tie motion to a specific change or action, and respect reduced-motion settings.
- Give each label and message one purpose. Use consistent action names across controls and feedback. Give error and empty states a clear recovery action when one is available.
- Inspect the rendered interface at supported sizes for hierarchy, overflow, legibility, and focus visibility. Reuse the project's tokens and check for conflicting CSS rules where the implementation changes them.
