# Remotion preview and render

Use project scripts or the already-installed CLI. Substitute the actual composition ID and user-approved local output path. Check preview size, frame boundaries, and caption timing where applicable. Render only a requested local output, then verify the resulting file.

Efes selected these passages from the Remotion Codex plugin v4.0.548. Copyright (c) 2026 Remotion. [MIT License](../LICENSE).

## Studio preview

> Verbatim excerpt from [skills/remotion-best-practices/remotion-studio/REFERENCE.md, lines 15-24](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-studio/REFERENCE.md#L15-L24). Upstream Git blob `a58d3e0c777e8b0410278cc766eb3776270dab8c`.

In other agent clients, you can also let Studio open the browser automatically with the command above. If you have an in-app browser and intend to use it, run:

```bash
npx remotion studio --no-open
```

If the Studio is already opened, the URL will be printed and the command will exit.
Otherwise, a long-running process will start, and the URL will be printed.

When using `--no-open`, open the exact printed URL in the in-app browser and verify that Studio loads. Once a composition exists, verify that its video preview loads. Do not use `--no-open` if you cannot open the URL in the in-app browser.

## Local video render

> Verbatim excerpt from [skills/remotion-best-practices/remotion-render/REFERENCE.md, lines 15-21](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-render/REFERENCE.md#L15-L21). Upstream Git blob `95b4754924797400bc1c36b311ed1686d6fc8747`.

Render a video using:

```
npx remotion render [composition-id] out/video.mp4
```

Always pass the composition ID. Without it, Remotion shows an interactive picker, or fails in a non-interactive terminal. List the IDs with `npx remotion compositions`.
