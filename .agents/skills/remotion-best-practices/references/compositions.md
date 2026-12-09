# Remotion compositions

Add or update the requested registration in the project's existing root. For a new composition, use its agreed dimensions, duration, and frame rate. Keep existing registrations stable and apply source editability where supported by the installed version.

Efes selected these passages from the Remotion Codex plugin v4.0.548. Copyright (c) 2026 Remotion. [MIT License](../LICENSE).

## Registration and props

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/compositions.md, lines 8-59](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/compositions.md#L8-L59). Upstream Git blob `e042330a43a04ce83ea9a9dae643f19c7e70325f`.

A `<Composition>` defines the component, width, height, fps and duration of a renderable video.

## Source-editable registrations

Give each composition or still that should be edited independently in the
Studio its own authored JSX node. Use a JSX string literal for `id`, and keep
its metadata and editable default values directly on that node.

Programmatic registration is suitable when the generated compositions are
intentionally controlled as one source template and do not need to be
reordered, duplicated, deleted or edited individually in the Studio.

```tsx title="src/MyComposition.tsx"
type Props = {
  readonly title: string;
};

export const MyComposition = ({title}: Props) => <h1>{title}</h1>;
```

```tsx title="src/Root.tsx"
import {Composition} from 'remotion';
import {MyComposition} from './MyComposition';

export const RemotionRoot = () => {
  return (
    <>
      <Composition
        id="Launch"
        component={MyComposition}
        durationInFrames={180}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{title: 'Launch'}}
      />
      <Composition
        id="Recap"
        component={MyComposition}
        durationInFrames={240}
        fps={30}
        width={1920}
        height={1080}
        defaultProps={{title: 'Recap'}}
      />
    </>
  );
};
```

Both registrations can reuse the same component. Keeping them as separate JSX
nodes gives each one its own source-editing target.

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/compositions.md, lines 72-75](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/compositions.md#L72-L75). Upstream Git blob `e042330a43a04ce83ea9a9dae643f19c7e70325f`.

For Studio editing, keep `defaultProps` as an inline object literal on `<Composition>` or `<Still>`.
Keep values that should be written back directly in the object instead of deriving them from a loop variable.
Do not store it in a variable, import it, spread it, create it with a helper, or wrap it in `satisfies`.
Use `type` declarations for props rather than `interface` to ensure `defaultProps` type safety.

## Layout for video

> Verbatim excerpt from [skills/remotion-best-practices/remotion-create/video-layout.md, lines 1-9](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-create/video-layout.md#L1-L9). Upstream Git blob `3e6bc435ef83df62516c5a7a033809b8539445eb`.

You are designing a video, not a webpage.

- Decide what the viewer should notice first in each scene. Build the frame around that one thing.
- Keep important content inside a generous safe area. For 1080px-wide videos, keep key text at least 80px from the sides and 100px from the top and bottom.
- Do not add redundant elements.
- For 1080px-wide compositions, use these rough minimums:
  - Main headline: 84px
  - Important supporting text: 44px
- Scale those values with the composition width.
