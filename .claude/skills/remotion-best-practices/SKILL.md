---
name: remotion-best-practices
description: Use for requested Remotion work creating or editing React video compositions, timing scenes, displaying captions, previewing in Studio, or rendering a requested local output.
---

# Remotion Best Practices

Inspect the project's manifest, lockfile, scripts, composition entry, and local media references. For an existing project, follow its installed Remotion version, conventions, and composition IDs. For a requested new project, use the agreed folder and confirm the deliverable's dimensions, frame rate, duration, and media before registering the composition.

Load only the references the task needs.

- [Compositions](references/compositions.md) for new or existing compositions, independent Studio registrations, props, and video layout.
- [Timing and transitions](references/timing-and-transitions.md) for frame-based animation, sequence boundaries, cuts, or total duration.
- [Captions](references/captions.md) for existing caption data, SRT import, and captions that stay synchronized with edited clips.
- [Preview and render](references/preview-and-render.md) for previewing in Studio and producing a requested local output.

Use the project's existing commands and installed dependencies. Treat the upstream command examples as syntax for an already-installed CLI. Creating the skill or using its guidance does not authorize installing packages, downloading browser tooling, or modifying environment configuration. Keep secrets and private configuration values out of commands you surface, logs, and reports. Keep media and outputs local.

Preview in Studio or the project's existing preview surface when available. Check representative frames, sequence boundaries, and caption timing where relevant. Render only when a local output was requested. Report the composition ID, checks performed, and any rendered file.
