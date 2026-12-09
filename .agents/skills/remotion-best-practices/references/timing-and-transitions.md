# Remotion timing and transitions

Compute motion from the current frame and composition FPS. Clamp interpolation at its endpoints when the animated value must remain in range. Check sequence-relative timing at each cut in the installed version.

Efes selected these passages from the Remotion Codex plugin v4.0.548. Copyright (c) 2026 Remotion. [MIT License](../LICENSE).

## Frame-driven animation

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/timing.md, lines 22-43](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/timing.md#L22-L43). Upstream Git blob `4c224f8de06e3e2a4623e73171b4e3733546ff73`.

## Studio-editable animation patterns

When an animation should be editable in Remotion Studio, keep the `interpolate()` call directly in the `style` prop and prefer individual CSS transform properties:

```tsx
// 👍 Inline editable keyframes and transform shorthands
style={{
  scale: interpolate(frame, [0, 100], [0, 1]),
  translate: interpolate(frame, [0, 100], ["0px 0px", "100px 100px"]),
  rotate: interpolate(frame, [0, 100], ["20deg", "90deg"]),
}}

// 👎 Hidden values and transform strings become computed in Studio
const translateY = interpolate(frame, [0, 100], [0, 120]);
const rotation = interpolate(frame, [0, 100], [0, 20]);

style={{
  transform: `translateY(${translateY}px) rotate(${rotation}deg)`,
}}
```

Use `transform` strings only when individual CSS transform properties do not cover the effect, such as `skew()`, `perspective()`, or order-sensitive multi-transform chains.

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/timing.md, lines 59-71](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/timing.md#L59-L71). Upstream Git blob `4c224f8de06e3e2a4623e73171b4e3733546ff73`.

## Bézier easing

Pass values like you would to a CSS cubic-bezier function.

```ts
import { interpolate, Easing } from "remotion";

const opacity = interpolate(frame, [0, 0.3 * fps], [0, 1], {
  easing: Easing.bezier(0.16, 1, 0.3, 1),
  extrapolateLeft: "clamp",
  extrapolateRight: "clamp",
});
```

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/sequencing.md, lines 8-23](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/sequencing.md#L8-L23). Upstream Git blob `9843a701bd4774a59b3348e1e7b064b01746e724`.

# Choose the timing boundary

Put timing props directly on a built-in interactive component or one made with
`Interactive.create()` when that item should be edited independently. Set audio
timing and volume on `Audio` from `@remotion/media`.

Use a shared `Sequence` when several layers must inherit the same trim, speed,
or start time, when overriding dimensions for descendants, or when the child
does not accept timing props. Choose `layout="none"` if the group should not
add a layout element; otherwise its absolute-fill layout also positions the
contents.

Use `Track` for non-overlapping items with independent positions and
`TransitionSeries` for consecutive items that should shift together when a
duration changes. Keep the series' own sequence boundaries, including when a
child already accepts timing props.

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/timing-props.md, lines 73-81](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/timing-props.md#L73-L81). Upstream Git blob `e2d81e37ec82ac1c5bb730623a70a1a3590531f3`.

### Order of operations

1. `from` positions the item in its parent timeline.
2. `trimBefore` sets the first frame of the item's own timeline.
3. `durationInFrames` selects the range of the item's own timeline.
4. `playbackRate` stretches or compresses the selected range.
5. `loop` repeats the selected range until the parent ends.

Children calling `useCurrentFrame()` get `trimBefore + (frame - from) * playbackRate`.

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/transitions.md, lines 8-19](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/transitions.md#L8-L19). Upstream Git blob `84b30b9e9d8ca8dce86a225eb96c9bd79791daa2`.

## TransitionSeries

`<TransitionSeries>` arranges scenes and supports two ways to enhance the cut point between them:

- **Transitions** (`<TransitionSeries.Transition>`) — crossfade, slide, wipe, etc. between two scenes. Shortens the timeline because both scenes play simultaneously during the transition.
- **Overlays** (`<TransitionSeries.Overlay>`) — render an effect (e.g. a light leak) on top of the cut point without shortening the timeline.

For a multi-scene timeline, keep the outer `<TransitionSeries>` visible in the
timeline. Studio favors the active scene sequence when the two have the same
full-frame canvas outline.

Children are absolutely positioned.

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/transitions.md, lines 181-186](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/transitions.md#L181-L186). Upstream Git blob `84b30b9e9d8ca8dce86a225eb96c9bd79791daa2`.

## Transition props

`<TransitionSeries.Transition>` requires:

- `presentation` — the visual effect (e.g. `fade()`, `slide()`, `wipe()`).
- `timing` — controls speed and easing (e.g. `linearTiming()`, `springTiming()`).

> Verbatim excerpt from [skills/remotion-best-practices/remotion-markup/transitions.md, lines 238-247](https://github.com/remotion-dev/codex-plugin/blob/7580c66d544f61b5b8b6710b40ff416564749d6a/skills/remotion-best-practices/remotion-markup/transitions.md#L238-L247). Upstream Git blob `84b30b9e9d8ca8dce86a225eb96c9bd79791daa2`.

## Duration calculation

Transitions overlap adjacent scenes, so the total composition length is **shorter** than the sum of all sequence durations. Overlays do **not** affect the total duration.

For example, with two 60-frame sequences and a 15-frame transition:

- Without transitions: `60 + 60 = 120` frames
- With transition: `60 + 60 - 15 = 105` frames

Adding an overlay between two other sequences does not change the total.
