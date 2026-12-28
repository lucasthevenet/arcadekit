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

- The panel follows the first game of a program, and the next one when that ends. It keeps its corner and stays open or minimized.
- Other tools, such as a `Profiler`, can watch the game that the panel follows.
- `Inspector.Inspector` is the panel as a service, with `open`, `close`, `checkpoint`, `recording` and `profile`. Its `watch` shows a session that you step yourself.

**Breaking:** `Inspector.mount`, `Inspector.layer(source, options)` and `Inspector.Handle` are gone.

| Before | Now |
| --- | --- |
| `Inspector.mount(handle, options)` and `Browser.drive` | `Effect.provide(Inspector.layer(options))` around `Browser.run` |
| `Inspector.mount(session, options)` | `inspector.watch(session)` on the `Inspector.Inspector` service |
| `panel.stop` | Close the scope of the layer |
| `Inspector.Unavailable` when another tool watches the game | Both tools watch it |
