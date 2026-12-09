# Remotion captions

Use the project's existing caption element or renderer and user-supplied caption data. Follow the clip's timing boundary so trims and speed changes keep captions synchronized. For a local file, handle read and parse failures before continuing the render.

Efes selected these passages from the Remotion Codex plugin v4.0.548. Copyright (c) 2026 Remotion. [MIT License](../LICENSE).

## Caption data

> Verbatim excerpt from [skills/remotion-best-practices/remotion-captions/REFERENCE.md, lines 7-24](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-captions/REFERENCE.md#L7-L24). Upstream Git blob `c3dc030920964819e9ddf7809d85b3ba5e5ac467`.

All captions must be processed in JSON. The captions must use the [`Caption`](https://www.remotion.dev/docs/captions/caption.md) type which is the following:

```ts
import type { Caption } from "@remotion/captions";
```

This is the definition:

```ts
type Caption = {
  text: string;
  startMs: number;
  endMs: number;
  timestampMs: number | null;
  confidence: number | null;
  pageBreakAfter?: boolean;
};
```

> Verbatim excerpt from [skills/remotion-best-practices/remotion-captions/import-srt-captions.md, lines 8-10](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-captions/import-srt-captions.md#L8-L10). Upstream Git blob `1a809442e3bdb42b3c49ba0d7bfa6f2973e3b427`.

# Importing .srt subtitles into Remotion

If you have an existing `.srt` subtitle file, you can import it into Remotion using `parseSrt()` from `@remotion/captions`.

> Verbatim excerpt from [skills/remotion-best-practices/remotion-captions/import-srt-captions.md, lines 26-67](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-captions/import-srt-captions.md#L26-L67). Upstream Git blob `1a809442e3bdb42b3c49ba0d7bfa6f2973e3b427`.

## Reading an .srt file

Use `staticFile()` to reference an `.srt` file in your `public` folder, then fetch and parse it:

```tsx
import { useState, useEffect, useCallback } from "react";
import { staticFile, useDelayRender } from "remotion";
import { parseSrt } from "@remotion/captions";
import type { Caption } from "@remotion/captions";

export const MyComponent: React.FC = () => {
  const [captions, setCaptions] = useState<Caption[] | null>(null);
  const { delayRender, continueRender, cancelRender } = useDelayRender();
  const [handle] = useState(() => delayRender());

  const fetchCaptions = useCallback(async () => {
    try {
      const response = await fetch(staticFile("subtitles.srt"));
      const text = await response.text();
      const { captions: parsed } = parseSrt({ input: text });
      setCaptions(parsed);
      continueRender(handle);
    } catch (e) {
      cancelRender(e);
    }
  }, [continueRender, cancelRender, handle]);

  useEffect(() => {
    fetchCaptions();
  }, [fetchCaptions]);

  if (!captions) {
    return null;
  }

  return (
    <>
      {/* Use captions here */}
    </>
  );
};
```

## Clip-relative captions

> Verbatim excerpt from [skills/remotion-best-practices/remotion-captions/display-captions.md, lines 36-46](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-captions/display-captions.md#L36-L46). Upstream Git blob `15326d17852e753ee408f5d033b3cd2017bcbf1d`.

## One component per captioned source

To link captions together with a video source, make a new component with `Interactive.create()` and `layout: 'absolute-fill'`.

Reuse that exported component for every cut or repeat of the same source.

Then, cuts, speed-up, slow-downs, and trims can be achieved using by putting `from`, `trimBefore`, `durationInFrames`, and `playbackRate` on its instances.

Captions have only one source of truth, we don't need to duplicate if a clip is split.

And Captions remain editable in the Studio.

> Verbatim excerpt from [skills/remotion-best-practices/remotion-captions/display-captions.md, lines 146-148](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-captions/display-captions.md#L146-L148). Upstream Git blob `15326d17852e753ee408f5d033b3cd2017bcbf1d`.

## White-space preservation

The captions are whitespace sensitive. You should include spaces in the `text` field before each word.
