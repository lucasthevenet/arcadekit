# Composing renderer views in browser scenes

Starting from [#803](https://github.com/lucasthevenet/arcadekit/pull/803). A browser scene owns layout. A viewport renders an existing instance, whether that instance is local or hosted. UI composition never initializes another world.

```ts
const Board = Three.scene(Dominoes).make({ size: [1080, 540], view: drawBoard })
const WebDominoes = Browser.scene(Dominoes).make({
  view: (h, m) => h.main(
    h.viewport(Board),
    h.output(String(m.fallen)),
    h.button.on("click", new Push()).children("Push")
  )
})
const play = BrowserHost.run(WebDominoes, {}, root)
```

- `h.viewport(Board)` presents the current scene. Place additional viewports alongside it for a map or another camera. Only one control profile owns input per game instance. An additional surface can explicitly opt out.
- `h.children.arena(arena.hosted ? Circuit : Training)` places an existing child. Both renderers must match its logic. A browser presentation such as `arena(WebArena)` remains valid when the child itself contains HTML. Search preserves the live practice arena. A handoff changes instance IDs.
- Use an ordinary Effect UI layout and CSS for overlays. The host scopes the device, assets and listeners to its canvas. Each renderer reads committed state. Drawing, switching and removing presentations never advance the simulation.
- Keep HTML, renderer assets and browser APIs out of headless rules. Keep `BrowserHost.attach` for a caller-owned session. Move direct 2D painting into Canvas presentations. No native package or additional routing API.

## Review order

| Branch suffix | Change | Verification |
| --- | --- | --- |
| 01-render | Extract drawing against an existing frame. Add an immediate Canvas drawing node. | Renderer unit tests for frame interpolation, assets, disposal and Canvas state isolation |
| 02-browser | Generalize the current viewport and drive registered presentations from one browser host. Move Pong and Rally's 2D drawing to Canvas. | Type checks and browser tests for parallel mounts, controls, remounts, errors and cleanup |
| 03-children | Allow matching renderers in child placements and exercise switching. | Wrong-scene type tests, keyboard and pointer targeting, continuity and disposal |
| 04-three | Compose Domino Run and Lantern Hill inside HTML. | WebGL, camera, layout, teardown and 300 tick Rapier replay |
| 05-canvas | Migrate hybrid Canvas examples and scoped game integrations. | Example tests for input, assets, picking, zoom, resolution and inspector |
| 06-guide | Document the composition contract, update examples and release guidance. | Full unit, browser, standalone example and documentation checks |

Each branch builds on the preceding PR. Existing standalone renderer hosts remain useful for renderer-only programs. The browser runtime supplies its services to mounted views and preserves application service requirements.
