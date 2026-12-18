# One view API across ArcadeKit

This stack starts on [#821](https://github.com/lucasthevenet/arcadekit/pull/821). It updates the shared surface described in [SCENE-RUNTIME.md](./SCENE-RUNTIME.md).

## Contract

Use `view: (h, model) => content` on a leaf or parent. Read `h.props` and the typed `h.children` helpers just as in `Browser.scene`. Graphical hosts provide their own drawing vocabulary, `h.size`, `h.tick`, `h.lerp`, `h.alpha`, `h.world`, `h.prepared` and any declared `h.assets`. A graphical view returns one node, a placement, null or an ordered array of these. The host flattens a child at its placement. Only the root needs a surface size. Browser keeps Effect UI's HTML content and viewport composition.

```ts
const Track = Canvas.scene(Race).make({
  view: (h, model) => h.circle("runner", {
    x: h.lerp(m => m.distance), y: 80, radius: 9,
    fill: model.charges ? "#7cedcf" : "#fff"
  })
})

const Screen = Canvas.scene(WindRelay).make({
  size: [480, 160],
  view: (h, model) => [
    h.rect("sky", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.children.lobby(Home),
    h.children.race(Track),
    model._tag === "Racing" ? h.text("run", {
      x: 12, y: 24, font: "14px sans-serif", fill: "#fff", value: model.runId
    }) : null,
    h.children.pause(Menu),
    h.children.results(Finish)
  ]
})
```

## Runtime guarantees

- Logic owns the instance and determines input focus. A view can inspect `active`, `status`, `hosted` and `pending` and change the presentation without restarting the game.
- Views are pure descriptions. They may run for a candidate before it becomes visible. Acquire resources in scopes. Keep the outgoing view and controls while a replacement prepares. Release cancelled, failed and retired candidates.
- Keep overrides and temporary input contexts independent of the mounted view. Reuse retained objects for stable instances and views. Isolate repeated instances and separate mounts.
- The renderer never creates, steps or restores child logic. No presentation work runs during headless execution, verification or replay branching.

## Review sequence

1. [#823](https://github.com/lucasthevenet/arcadekit/pull/823) **Graphical helpers.** Move leaf views, standalone painting, viewports, adapters and examples to the model argument. Verify type inference, assets and interpolation. Preserve Vgpu’s native WebGPU command `h.draw(key, options, bindings, call)`.
2. [#824](https://github.com/lucasthevenet/arcadekit/pull/824) **Lifecycle.** Decouple input overrides from presentation defaults. Supply candidate state and child metadata to the scoped preparation hook. Verify pre-entry rebinding, ownership, cancellation and restore.
3. [#825](https://github.com/lucasthevenet/arcadekit/pull/825) **Composition.** Replace static layout compilation with typed, ordered descriptions and per-instance reconciliation. Delete the parent drawing callback. Exercise live model changes, alternative views, hosted sessions, dynamic loading, cancellation, retained ordering and errors.
4. **Examples and guides.** Demonstrate mixed content and conditional child views. Update package and guide examples and release notes. Run the full workspace, browser, end-to-end and documentation checks.

No compatibility overloads or native package. Review and merge in order.
