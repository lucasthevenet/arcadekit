---
title: "Inspect a running game"
topics: [inspector]
---

Mount the inspector in the same Effect scope as your page during development. It works with any handle `Browser.attach` returns, whatever the view draws. The panel runs in a local iframe and has no server, network connection or dependency on Effect UI. Use your root view for `GameView` and your input group for `Pad`.

```ts
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"

export function debug(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    const handle = yield* Browser.attach(GameView, element, { actions: [Pad] })
    yield* Inspector.mount(handle, { open: true, maxTicks: 600 })
    yield* Browser.drive(handle, element)
  }))
}
```

A page is a tree: the local scenes of the page itself, and the sessions they select as children. The transport bar's picker says which part the panel reads. **Local tree** shows every node, the sessions included; a session shows that board on its own, with the clock, the checkpoint and the recording that belong to it.

**Pause** stops the host clock, so every session under it stops with it. Use the arrows to browse the window or advance one tick while paused. Scrubbing the timeline, or selecting an activity row or a profile bar, pauses the game on that tick. The panel and the page both show it: models, worlds and physics bodies go back to where that commit had them, and forward again as you return. No tick runs again. A tick keeps one commit of each session, the predicted one. On an earlier tick, a scene that reads what is confirmed is shown that one too. Input is not kept, so a view that draws its controls shows them released. **Resume** returns to the live edge.

| Tab | What to look for |
| --- | --- |
| **Tree** | Select a node to see its path, key, model, props, place in the tree and random state. Changed scalar fields show the preceding value. |
| **Activity** | Filter by kind, name or scene. **Input** is a press or a choice, with the player or seat that made it. **Sent** and **Emitted** are messages between scenes. A **Transition** is a node the tree mounted or unmounted. Select a row to read its data. |
| **World** | Enter an entity index or step between live entities. Inspect its generation, components, relations, resources and the systems that ran. |
| **Profile** | Select a slow tick, inspect its system timings and compare display frames, memory and network samples. |

Pass a `Session.Running` instead of a handle to follow a game you step yourself, in a browser or in a test. It has no display frames and no clock of its own, so the transport only browses what the tool has seen.

The launcher starts in `"BottomRight"`. Set `position` to another corner or move it from the panel menu. `yield* panel.open` expands the panel, `yield* panel.close` minimizes it and `yield* panel.stop` removes it and hands the clock back. `Inspector.layer(source, options)` mounts for a layer's lifetime. Mounting twice over one tree, or mounting without a browser document, fails with `Inspector.Unavailable`: one tool can watch a session at a time, so `Profiler.attach` over a page the panel already watches fails the same way.

The window holds the last `maxTicks` ticks (default 300), their commits and their timings, even when minimized. Lower it for memory-heavy worlds. **Clear** starts a new window at the live tick and leaves a paused game paused. Nothing is measured while no tool watches, so a page without the panel pays one call per tick and allocates nothing.

- **Checkpoint** downloads the selected tick of the selected session. `yield* panel.checkpoint` returns the same JSON, which `Session.run` accepts as `checkpoint`.
- **Replay** downloads what the session recorded. `yield* panel.recording` returns a `Replay.Recording` for `Replay.verify` or `Replay.over`. A session only records when it was asked to.
- **Load** opens a checkpoint or a recording from disk and browses it against the selected session's logic, without touching the live game. The live edge is one click away.

Review checkpoints and replays before sharing files. They include full simulation data even when a value is collapsed or shortened on screen.

```ts
import type { Collisions } from "arcadekit/inspector"

const surface = () => {
  const canvas = document.querySelector("canvas")
  return canvas === null ? undefined : { canvas, size: [12, 9] as const }
}

export const collisions = {
  surface,
  project: ({ size, x, y }: Collisions.Point) => ({ x: size[0] / 2 + x, y })
}
```

Pass `collisions` to draw solver geometry over your own canvas: the panel asks for the canvas each frame, you say where a point in world space lands on it, and the overlay follows the tick the panel shows. `size` is the logical size of the panel, which is `[canvas.clientWidth, canvas.clientHeight]` for one that [fills its element](/guides/renderers/#fill-the-window). `Profiler.attach(source, options)` is the profiler alone, without a panel, for a bench or a test: `yield* profile.snapshot` returns the same JSON the **Report** button downloads, and `Profiler.traffic()` wraps a `Transport.Connection` to count the bytes a session sends and receives.

Run `pnpm run test:inspector` to exercise the panel in Chromium and check an exported replay in Node.
