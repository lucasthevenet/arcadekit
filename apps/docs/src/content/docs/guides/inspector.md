---
title: "Inspect a running game"
topics: [inspector]
---

Mount the inspector in the same Effect scope as your game during development. It works with any renderer hosted by `BrowserHost`. The overlay runs in a local iframe and has no server, network connection or dependency on Effect UI.

```ts
import { Effect } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"
import { RelayScreen } from "./examples/relay/relay-canvas.ts"

export function debug(canvas: HTMLCanvasElement) {
  return Effect.scoped(Effect.gen(function*() {
    const game = yield* BrowserHost.mountEffect(RelayScreen, {}, canvas)
    yield* Inspector.mount(game, { open: true, maxTicks: 600 })
    yield* game.awaitExit
  }))
}
```

**Pause** stops simulation ticks. Use the arrows to browse history or advance one tick at the live edge. Dragging the timeline previews a committed tick without running policies or changing live state. The host redraws historical scenes while their original instances still own their resources. If an instance has retired, the canvas stays at the latest tick and the panel labels the difference. **Resume** and Escape return to the latest simulation state, clear held keys and reset the frame clock. Background effects and loading can still finish while paused.

| Panel | What to look for |
| --- | --- |
| **Scenes** | Select a scene instance to see its status, local tick, model, sampled input, props, prepared data and random state. Changed scalar fields show the preceding value. |
| **Activity** | Filter messages, events and transitions by kind, name or scene. Transitions show changes to the child tree and requests to join or leave a session. Select a row to inspect its tick and expand the payload and inspect event sources, including the originating player slot. |
| **World** | Enter an entity index or step between live entities. Inspect its generation, components, incoming and outgoing relations, resources and scheduled systems. |
| **Profile** | Select a slow tick, inspect its system timings and compare display frames, memory and network samples. |

Pass a `Session.open` handle instead to follow a manually stepped game in a browser. **Freeze history** pins the displayed window while the simulation continues. Return to live to see new commits.

The default launcher starts in `"BottomRight"`. Set `position` to another corner or use the panel menu. `yield* inspector.open` expands the panel, `yield* inspector.close` minimizes it and `yield* inspector.stop` removes it. Scope exit releases history and resumes a paused host. `Inspector.layer(game, options)` mounts for a layer's lifetime. Mounting twice on the same handle, passing an invalid history size or mounting without a browser document fails with `Inspector.Unavailable`.

History holds references to the last `maxTicks` completed ticks (default 300) and their starting state, even when minimized. Lower the limit for memory-heavy worlds. **Clear history** starts a new window at the live tick. Encoding happens on export, so large replays can take time.

- **Checkpoint** downloads the selected state. `yield* inspector.checkpoint` returns its JSON for `Session.restore`.
- **Replay** downloads the whole retained window. `yield* inspector.recording` returns a `Replay.Recording` for `Replay.verify`, `Replay.seek` or `Replay.branch`. Use the same optional `build` key during playback. Encoding failures surface as `Replay.RecordingError` and leave the game running.

Review checkpoints and replays before sharing files. They include full simulation data even when a value is collapsed or shortened on screen. Run `pnpm run test:inspector` to exercise the overlay in Chromium and check an exported replay in Node.
