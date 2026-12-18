# One scene definition across hosts

The root and its descendants use `Scene.define(spec).logic(program)`. The result is an immutable, pipeable scene. `Scene.withPolicy` and `Scene.withPreparation` attach services. `Scene.withPrepared` supplies a deterministic fixture. A policy runs on the authority after confirmation and belongs to the match. Resources belong to an instance. Replaying evidence acquires neither.

```ts
const Ranked = WindRelay.pipe(Scene.withPolicy(SubmitResult))
const session = yield* Session.open(Ranked, {})
const verified = yield* Replay.verify(Ranked, tape)
const OnlineArena = Multiplayer.define(ArenaLogic, { maxPlayers: 2, input: {} })
```

A renderer completes a scene with a view. A child borrows the surface, frame and instance it was given. Every `view(h, model)` returns content in paint order. A parent can place its own nodes before, between and after child views. See [the unified view contract](./UNIFIED-VIEWS.md). Put child controls on its view and shortcuts for the parent on the placement. The parent declaration controls simulation lifetime, input eligibility and restoration. A browser can place a renderer alongside HTML with the same child helpers.

```ts
const Run = Canvas.scene(Race).make({ view: drawRace })
const Menu = Canvas.scene(Pause).make({ view: drawMenu })
const Screen = Canvas.scene(WindRelay).make({
  size: [480, 160],
  view: h => [
    h.rect("sky", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.children.lobby(LobbyView),
    h.children.race(Run),
    h.children.pause(Menu),
    h.children.results(ResultsView)
  ]
})
```

## Stack and checks

1. [#817](https://github.com/lucasthevenet/arcadekit/pull/817) Pipeable logic and direct sessions. Check identity, inherited configuration, service and error inference, cleanup and cold restore.
2. [#818](https://github.com/lucasthevenet/arcadekit/pull/818) Direct scenes for replay, multiplayer and server execution. Migrate consumers of headless definitions. Verify offline playback, prediction, authority policies and fixtures.
3. [#819](https://github.com/lucasthevenet/arcadekit/pull/819) Compose renderer children on a shared surface. Verify drawing order, repeated instances, input, asset ownership, crossfades and the four adapters.
4. [#820](https://github.com/lucasthevenet/arcadekit/pull/820) Remove the Simulation namespace and its wrappers. Renderer builders, registries and examples moved together in #819 to keep that step independently buildable. Check the whole workspace, browser and end-to-end suites.
5. Update guides, package references and release notes. Generate and verify the documentation and playable examples.

This alpha has no compatibility aliases. Multiplayer rules still target a single replicated scene. A local scene tree can join it. Deterministic stepping and execution plans stay internal.
