---
title: "Inspect a running game"
topics: [devtools]
---

The inspector comes in a package of its own. Install the version that matches your `arcadekit`:

```sh
pnpm add -D @arcadekit/devtools@alpha
```

Provide `DevTools.layer` beside the other layers of your page during development. The page finds it there, whatever the view draws, and nothing else in your program changes. The panel runs in a local iframe and needs no server or network connection. A [coding agent can read the same games](/guides/agents/), and with Vite one plugin adds both. Use your root view for `GameView` and your [table of keys](/guides/input/#say-which-keys-do-it) for `PadKeys`.

```ts
import { Effect, Layer } from "effect"
import { Input } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { DevTools } from "@arcadekit/devtools"

export const play = (element: HTMLElement) =>
  Browser.run(GameView, element).pipe(
    Effect.provide([
      Canvas.layer, Input.layer(PadKeys),
      import.meta.env.DEV ? DevTools.layer({ open: true, maxTicks: 600 }) : Layer.empty
    ]),
    Effect.scoped
  )
```

`import.meta.env.DEV` is how Vite marks a development build. Another bundler has its own flag.

A page is a tree of nodes, and some of them hold a match. The picker beside the transport buttons says which part the panel reads. It appears when there is more than one part. **Page** shows the nodes of the page itself. A match goes by the path of the node that holds it, such as `Page/Match`, and shows the nodes of the game with the clock, the checkpoint and the recording that belong to it.

**Pause** stops the host clock, so every match on the page stops with it. Use the arrows to browse the window or advance one tick while paused. Scrubbing the timeline, or selecting an activity row or a profile bar, pauses the game on that tick. The panel and the page both show it: the nodes, worlds and physics bodies of each match go back to where that commit had them, and forward again as you return. No tick runs again. A tick keeps one commit of each match, the predicted one. The nodes of the page keep no past, so a menu or a score that the page counts stays as it is. What [follows a game node](/guides/page/) ended with it, so a game node that is gone by now is not drawn in an earlier tick. **Resume** returns to the live edge.

| Tab | What to look for |
| --- | --- |
| **Nodes** | Select a node to see its states, its pose, its props and the link of a match it holds. A state goes by the name `make` returns it under. One that a node keeps to itself goes by its place, such as `State 2`. `Pace` is how fast time goes for a node with a [time scale](/guides/time-scale/). Changed scalar fields show the preceding value. The root of a match also shows what the game `shows`, the seed, the roster and the random state. |
| **Activity** | Filter by kind, or by a name or node. **Input** is a press or a message of a player, with the player that made it. **Emitted** is a message the game announced. A **Transition** is a node that came or went. **Log** shows what a node logged with `Effect.log` and the like, with its level. Select a row to read its data. |
| **World** | Select a node that holds an [ECS world](/guides/ecs/). Enter an entity index or step between live entities. Inspect its generation, components and relations, and the resources and systems of the world. |
| **Profile** | Select a slow tick, see which nodes and systems took the time and compare display frames, memory and network samples. |

The launcher starts in `"BottomRight"`. Set `position` to another corner or move it from the panel menu. The panel goes away with its layer and resumes a game that it paused. Without a browser document, or with a `maxTicks` below one, the layer fails with `DevTools.Unavailable`.

## Read the panel from your program

The layer also provides the panel as a service. `yield* devtools.open` expands it and `yield* devtools.close` minimizes it, also before a game runs. `devtools.watch` adds a `Session.Running` that you step yourself, until the scope closes.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { DevTools } from "@arcadekit/devtools"

export const stepped = Effect.gen(function*() {
  const devtools = yield* DevTools.DevTools
  const session = yield* Session.run(RaceGame, { props: { runId: "practice" } })
  yield* devtools.watch(session)
  yield* session.tick()
  return yield* devtools.checkpoint
}).pipe(Effect.scoped, Effect.provide(DevTools.layer({ open: true })))
```

Such a session has no display frames and no clock of its own, so the transport only browses what the panel has seen. Its budget is the time of one tick at the rate of its game, unless you set `hz`.

## Read the logs

What your nodes log is in **Activity**, beside the input and the messages of the same tick. You need no logger for it, and the loggers of your program go on as before. `yield* devtools.logs` returns the last thousand entries of all the games, oldest first:

```ts
import { Effect } from "effect"
import { DevTools } from "@arcadekit/devtools"

export const warnings = Effect.gen(function*() {
  const devtools = yield* DevTools.DevTools
  const logs = yield* devtools.logs
  return logs.filter(({ level }) => level === "Warn" || level === "Error")
})
```

Each entry has the name of its game, the path of the match and of the node, and the tick in the timeline of that game. When a rollback runs a tick again, the entries of the new run take the place of the old ones, so you read each tick once. The entries of a game stay after it ends. The log also has what no node said, such as why a page or a room stopped. Those entries have no `game` and no `node`, so only `devtools.logs` shows them.

The level that your program sets decides here too. With `References.MinimumLogLevel` at `"Warn"`, nothing below a warning is kept. A `Redacted` value stays hidden.

## Several games and several tools

The panel lists every game that runs under its layer: each page, each room that `Room.open` opens, and each session that you give to `devtools.watch`. The picker groups the parts by game. A page goes by the class of its root node, a page that `Browser.game` made by the name of its game, a room by its own name, and a session by the name of its program. When two games share a name, the later one gets a number, such as `Depot 2`. With more than one game, each part in the picker names its game, such as `Depot · Page`, so the closed picker still says which game you read.

Pick a part of another game to switch the timeline, the tabs, and the exports to that game. The panel keeps the last ticks of every game, so you also see those that ran before you picked it. Each game counts its own ticks and has its own timeline. The tab stays the same. If you paused the game that you leave, it resumes.

When the game on show ends, the panel shows the next one. While no game runs, the panel says **Nothing to inspect**, and reading it fails with `DevTools.ReadFailed`.

Any number of tools can watch the same game, and `arcadekit/inspect` has what the panel itself reads, for a tool of your own. `Profiler.attach` works on a page that the panel lists, and both see the same ticks. One that stops leaves the others measuring. All of them use the one clock of the page, so the last tool that pauses or resumes it decides.

## Export what you see

The panel holds the last `maxTicks` ticks of each game (default 300), their commits and their timings, even when minimized. Lower it for memory-heavy worlds or many games. **Clear** starts a new window at the live tick, drops the logs of that game and leaves a paused game paused. Nothing is measured while no tool watches, so a page without the panel pays one call per tick and allocates nothing.

- **Checkpoint** downloads the selected tick of the selected match, or of the first one while **Page** is selected. `yield* devtools.checkpoint` returns the same JSON, which `Session.local` accepts as `resume`.
- **Replay** downloads what the match recorded. `yield* devtools.recording` returns a `Replay.Recording` for `Replay.verify` or `Replay.run`. A match only records when the page was started with `record: true`.
- **Open** reads a checkpoint or a recording from disk and browses it with the rules of the selected match, without touching the live game. Select a match first. The live edge is one click away.

Review checkpoints and replays before sharing files. They include everything the game holds even when a value is collapsed or shortened on screen.

## Draw the collisions

```ts
import type { Collisions } from "@arcadekit/devtools"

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
