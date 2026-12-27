---
title: "Inspect a running game"
topics: [inspector]
---

Mount the inspector in the same Effect scope as your page during development. It works with any handle `Browser.attach` returns, whatever the view draws. The panel runs in a local iframe and has no server, network connection or dependency on Effect UI. Use your root view for `GameView` and your [table of keys](/guides/input/#say-which-keys-do-it) for `PadKeys`.

```ts
import { Effect } from "effect"
import { Input } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"

export function debug(element: HTMLElement) {
  return Effect.scoped(Effect.gen(function*() {
    const handle = yield* Browser.attach(GameView, element).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* Inspector.mount(handle, { open: true, maxTicks: 600 })
    yield* Browser.drive(handle, element)
  }))
}
```

A page is a tree of nodes, and some of them hold a match. The picker beside the transport buttons says which part the panel reads. **Page** shows the nodes of the page itself. A match goes by the path of the node that holds it, such as `Page/Match`, and shows the nodes of the game with the clock, the checkpoint and the recording that belong to it.

**Pause** stops the host clock, so every match on the page stops with it. Use the arrows to browse the window or advance one tick while paused. Scrubbing the timeline, or selecting an activity row or a profile bar, pauses the game on that tick. The panel and the page both show it: the nodes, worlds and physics bodies of each match go back to where that commit had them, and forward again as you return. No tick runs again. A tick keeps one commit of each match, the predicted one. The nodes of the page keep no past, so a menu or a score that the page counts stays as it is. What [follows a game node](/guides/page/) ended with it, so a game node that is gone by now is not drawn in an earlier tick. **Resume** returns to the live edge.

| Tab | What to look for |
| --- | --- |
| **Nodes** | Select a node to see its states, its pose, its props and the link of a match it holds. A state goes by the name `make` returns it under. One that a node keeps to itself goes by its place, such as `State 2`. Changed scalar fields show the preceding value. The root of a match also shows what the game `shows`, the seed, the roster and the random state. |
| **Activity** | Filter by kind, or by a name or node. **Input** is a press or a message of a player, with the player that made it. **Emitted** is a message the game announced. A **Transition** is a node that came or went. Select a row to read its data. |
| **World** | Select a node that holds an [ECS world](/guides/ecs/). Enter an entity index or step between live entities. Inspect its generation, components and relations, and the resources and systems of the world. |
| **Profile** | Select a slow tick, see which nodes and systems took the time and compare display frames, memory and network samples. |

Pass a `Session.Running` instead of a handle to follow a game you step yourself, in a browser or in a test. It has no display frames and no clock of its own, so the transport only browses what the tool has seen.

The launcher starts in `"BottomRight"`. Set `position` to another corner or move it from the panel menu. `yield* panel.open` expands the panel, `yield* panel.close` minimizes it and `yield* panel.stop` removes it and hands the clock back. `Inspector.layer(source, options)` mounts for a layer's lifetime. Mounting twice over one game, or mounting without a browser document, fails with `Inspector.Unavailable`: one tool can watch a session at a time, so `Profiler.attach` over a page the panel already watches fails the same way.

The window holds the last `maxTicks` ticks (default 300), their commits and their timings, even when minimized. Lower it for memory-heavy worlds. **Clear** starts a new window at the live tick and leaves a paused game paused. Nothing is measured while no tool watches, so a page without the panel pays one call per tick and allocates nothing.

- **Checkpoint** downloads the selected tick of the selected match, or of the first one while **Page** is selected. `yield* panel.checkpoint` returns the same JSON, which `Session.local` accepts as `resume`.
- **Replay** downloads what the match recorded. `yield* panel.recording` returns a `Replay.Recording` for `Replay.verify` or `Replay.run`. A match only records when the page was started with `record: true`.
- **Open** reads a checkpoint or a recording from disk and browses it with the rules of the selected match, without touching the live game. Select a match first. The live edge is one click away.

Review checkpoints and replays before sharing files. They include everything the game holds even when a value is collapsed or shortened on screen.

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

Pass `collisions` to draw solver geometry over your own canvas: the panel asks for the canvas each frame, you say where a point in world space lands on it, and the overlay follows the tick the panel shows. `size` is the logical size of the canvas, which is `[canvas.clientWidth, canvas.clientHeight]` for one that [fills its element](/guides/renderers/#fill-the-window). `Profiler.attach(source, options)` is the profiler alone, without a panel, for a bench or a test: `yield* profile.snapshot` returns what the **Profile** button at the bottom of the panel downloads, and `Profiler.traffic()` wraps a `Transport.Connection` to count the bytes a session sends and receives.

Run `pnpm run test:inspector` to exercise the panel in Chromium and check an exported replay in Node.
