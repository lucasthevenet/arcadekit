---
title: "Inspect a running game"
topics: [inspector]
---

Mount the inspector in the same Effect scope as your page during development. It works with any handle `Screen.attach` returns, whatever the view draws. The panel runs in a local iframe and has no server, network connection or dependency on Effect UI.

```ts
import { Effect } from "effect"
import { Screen } from "arcadekit/browser"
import { Inspect } from "arcadekit/inspector"
import { Pad, SorterView } from "./examples/inspector/inspector.ts"

export function debug(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    const handle = yield* Screen.attach(SorterView, element, { actions: [Pad] })
    yield* Inspect.mount(handle, { open: true, maxTicks: 600 })
    yield* Screen.drive(handle, element)
  }))
}
```

A page is a tree: the local scenes of the page itself, and the sessions they select as children. The transport bar's picker says which part the panel reads. **Local tree** shows every node, the sessions included; a session shows that board on its own, with the clock, the checkpoint and the recording that belong to it.

**Pause** stops the host clock, so every session under it stops with it. Use the arrows to browse the window or advance one tick while paused. Scrubbing the timeline reads a committed tick: models, worlds, events and messages come from that commit, while the canvas keeps drawing the live state. **Resume** returns to the live edge.

| Tab | What to look for |
| --- | --- |
| **Tree** | Select a node to see its path, key, model, props, place in the tree and random state. Changed scalar fields show the preceding value. |
| **Activity** | Filter messages, events and transitions by kind, name or scene. Transitions show nodes the tree mounted or unmounted. Select a row to read its payload and the seat that submitted it. |
| **World** | Enter an entity index or step between live entities. Inspect its generation, components, relations, resources and the systems that ran. |
| **Profile** | Select a slow tick, inspect its system timings and compare display frames, memory and network samples. |

Pass a `Session.Running` instead of a handle to follow a game you step yourself, in a browser or in a test. It has no display frames and no clock of its own, so the transport only browses what the tool has seen.

The launcher starts in `"BottomRight"`. Set `position` to another corner or move it from the panel menu. `yield* panel.open` expands the panel, `yield* panel.close` minimizes it and `yield* panel.stop` removes it and hands the clock back. `Inspect.layer(source, options)` mounts for a layer's lifetime. Mounting twice over one tree, or mounting without a browser document, fails with `Inspect.Unavailable`: the kernel lets one tool watch a session at a time, so `Profile.attach` over a page the panel already watches fails the same way.

The window holds the last `maxTicks` ticks (default 300), their commits and their timings, even when minimized. Lower it for memory-heavy worlds. **Clear** starts a new window at the live tick and leaves a paused game paused. Nothing is measured while no tool watches, so a page without the panel pays one call per tick and allocates nothing.

- **Checkpoint** downloads the selected tick of the selected session. `yield* panel.checkpoint` returns the same JSON, which `Session.run` accepts as `checkpoint`.
- **Replay** downloads what the session recorded. `yield* panel.recording` returns a `Replay.Recording` for `Replay.verifySession` or `Replay.over`. A session only records when it was asked to.
- **Load** opens a checkpoint or a recording from disk and browses it against the selected session's logic, without touching the live game. The live edge is one click away.

Review checkpoints and replays before sharing files. They include full simulation data even when a value is collapsed or shortened on screen.

```ts
import type { Colliders } from "arcadekit/inspector"

const surface = () => {
  const canvas = document.querySelector("canvas")
  return canvas === null ? undefined : { canvas, size: [12, 9] as const }
}

export const collisions = {
  surface,
  project: ({ size, x, y }: Colliders.Point) => ({ x: size[0] / 2 + x, y })
}
```

Pass `collisions` to draw solver geometry over your own canvas: the panel asks for the canvas each frame, you say where a point in world space lands on it, and the overlay follows the tick the panel shows. `Profile.attach(source, options)` is the profiler alone, without a panel, for a bench or a test: `yield* profile.snapshot` returns the same JSON the **Report** button downloads, and `Profile.traffic()` wraps a `Transport.Connection` to count the bytes a session sends and receives.

Run `pnpm run test:inspector` to exercise the panel in Chromium and check an exported replay in Node.
