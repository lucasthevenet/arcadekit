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

- `h.viewport(Board)` presents the current scene. Place additional viewports alongside it for a map or another camera. Only one control profile owns input per game instance. Set `input: false` on a secondary camera.
- With `const { arena } = h.children`, `arena(arena.hosted ? Circuit : Training)` places the existing child. Both renderers must match its logic. A browser presentation such as `arena(WebArena)` remains valid when the child itself contains HTML. Search preserves the live practice arena. A handoff changes instance IDs.
- Use an ordinary Effect UI layout and CSS for overlays. The host scopes the device, assets and listeners to its canvas. Each renderer reads committed state. Drawing, switching and removing presentations never advance the simulation.
- Keep HTML, renderer assets and browser APIs out of headless rules. Keep `BrowserHost.attach` for a caller-owned session. Move direct 2D painting into Canvas presentations. No native package or additional routing API.

## Review order

| PR and branch suffix | Change | Verification |
| --- | --- | --- |
| [#804](https://github.com/lucasthevenet/arcadekit/pull/804) 01-render | Extract drawing against an existing frame. Add an immediate Canvas drawing node. | Renderer unit tests for frame interpolation, assets, disposal and Canvas state isolation |
| [#805](https://github.com/lucasthevenet/arcadekit/pull/805) 02-browser | Generalize the current viewport and drive registered presentations from one browser host. Move Pong and Rally's 2D drawing to Canvas. | Type checks and browser tests for parallel mounts, controls, remounts, errors and cleanup |
| [#806](https://github.com/lucasthevenet/arcadekit/pull/806) 03-children | Allow matching renderers in child placements and exercise switching. | Wrong-scene type tests, keyboard and pointer targeting, continuity and disposal |
| [#807](https://github.com/lucasthevenet/arcadekit/pull/807) 04-three | Compose Domino Run and Lantern Hill inside HTML. | WebGL, camera, layout, teardown and 300 tick Rapier replay |
| [#808](https://github.com/lucasthevenet/arcadekit/pull/808) 05-canvas | Migrate hybrid Canvas examples and scoped game integrations. | Example tests for input, assets, picking, zoom, resolution and inspector |
| 06-guide | Document the composition contract, update examples and release guidance. | Switch a live child between WebGL and Canvas beside a persistent overview. Run unit, browser, standalone example and documentation checks |

Each branch builds on the preceding PR. Existing standalone renderer hosts remain useful for renderer-only programs. The browser runtime supplies its services to mounted views and preserves application service requirements.

## Verify the stack

Run from the repository root after `pnpm install --frozen-lockfile`.

```sh
pnpm test
pnpm exec vitest run --project browser
pnpm exec vitest run --project e2e
pnpm run docs:build
```

For a focused review, run `pnpm exec vitest run --project browser test/browser/presentation.test.ts test/browser/renderers.test.ts`. Check the [Rally track](examples/rally-track.ts), [Domino Run overlay](examples/dominoes-view.ts) and [Star Census cameras](examples/quality-view.ts) against the [composition guide](apps/docs/src/content/docs/guides/game.md).
