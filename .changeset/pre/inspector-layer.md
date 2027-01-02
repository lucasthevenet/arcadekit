---
"arcadekit": minor
"@arcadekit/devtools": minor
---

The inspector, the profiler and the collision lines move out of the core into `@arcadekit/devtools`. A game that does not install it no longer downloads them. Attach the panel with a layer. Provide `DevTools.layer` to `Browser.run` or `Browser.attach`, and it finds the page by itself:

```ts
import { DevTools } from "@arcadekit/devtools"

Browser.run(GameView, element).pipe(
  Effect.provide([
    Canvas.layer, Input.layer(PadKeys),
    import.meta.env.DEV ? DevTools.layer({ open: true, maxTicks: 600 }) : Layer.empty
  ]),
  Effect.scoped
)
```

- The panel lists every game that runs under the layer, grouped by game in its picker. A page that `Browser.game` made goes by the name of its game, a room by its own name, and with more than one game each part names its game, such as `Depot · Page`. It keeps the ticks of each, so a game that you pick later shows what it did before.
- When the game on show ends, the panel shows the next one. It keeps its tab and its corner, and stays open or minimized.
- Minimizing the panel, or leaving a game, resumes a game that the panel paused. A game that another tool paused stays paused.
- Other tools, such as a `Profiler`, can watch the same games.
- `DevTools.DevTools` is the panel as a service, with `open`, `close`, `checkpoint`, `recording` and `profile`. Its `watch` adds a session that you step yourself.
- `Inspect` from `arcadekit/inspect` is what the panel is built on, for a tool of your own. It hears of every running game, reads the nodes and worlds of a commit, and opens checkpoints and recordings.

**Breaking:** `arcadekit/inspector` is gone, and so are `Inspector.mount`, `Inspector.layer(source, options)` and `Inspector.Handle`. Install `@arcadekit/devtools` in the version of your `arcadekit`.

| Before | Now |
| --- | --- |
| `import { Collisions, Profiler } from "arcadekit/inspector"` | `import { Collisions, Profiler } from "@arcadekit/devtools"` |
| `Inspector.mount(handle, options)` and `Browser.drive` | `Effect.provide(DevTools.layer(options))` around `Browser.run` |
| `Inspector.mount(session, options)` | `devtools.watch(session)` on the `DevTools.DevTools` service |
| `panel.stop` | Close the scope of the layer |
| `Inspector.Unavailable` when another tool watches the game | Both tools watch it |
