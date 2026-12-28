---
"arcadekit": minor
---

Attach the inspector with a layer. Provide `Inspector.layer` to `Browser.run` or `Browser.attach`, and the panel finds the page by itself:

```ts
Browser.run(GameView, element).pipe(
  Effect.provide([
    Canvas.layer, Input.layer(PadKeys),
    import.meta.env.DEV ? Inspector.layer({ open: true, maxTicks: 600 }) : Layer.empty
  ]),
  Effect.scoped
)
```

- The panel lists every game that runs under the layer, grouped by game in its picker. A page that `Browser.game` made goes by the name of its game, and with more than one game each part names its game, such as `Depot · Page`. It keeps the ticks of each, so a game that you pick later shows what it did before.
- When the game on show ends, the panel shows the next one. It keeps its tab and its corner, and stays open or minimized.
- Minimizing the panel, or leaving a game, resumes a game that the panel paused. A game that another tool paused stays paused.
- Other tools, such as a `Profiler`, can watch the same games.
- `Inspector.Inspector` is the panel as a service, with `open`, `close`, `checkpoint`, `recording` and `profile`. Its `watch` adds a session that you step yourself.

**Breaking:** `Inspector.mount`, `Inspector.layer(source, options)` and `Inspector.Handle` are gone.

| Before | Now |
| --- | --- |
| `Inspector.mount(handle, options)` and `Browser.drive` | `Effect.provide(Inspector.layer(options))` around `Browser.run` |
| `Inspector.mount(session, options)` | `inspector.watch(session)` on the `Inspector.Inspector` service |
| `panel.stop` | Close the scope of the layer |
| `Inspector.Unavailable` when another tool watches the game | Both tools watch it |
