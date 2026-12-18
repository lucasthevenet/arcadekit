# One scene definition across hosts

The root and its descendants use `Scene.define(spec).logic(program)`. The result is an immutable, pipeable scene. `Scene.withPolicy` and `Scene.withPreparation` attach services. `Scene.withPrepared` supplies a deterministic fixture. A policy runs on the authority after confirmation and belongs to the match. Resources belong to an instance. Replaying evidence acquires neither.

```ts
const Ranked = WindRelay.pipe(Scene.withPolicy(SubmitResult))
const session = yield* Session.open(Ranked, {})
const verified = yield* Replay.verify(Ranked, tape)
const OnlineArena = Multiplayer.define(ArenaLogic, { maxPlayers: 2, input: {} })
```

A renderer completes a scene with a view. A child borrows the surface, frame and instance it was given. Presentation controls drawing order. The parent declaration controls simulation lifetime, input eligibility and restoration. A browser can place a renderer alongside HTML with the same child helpers.

```ts
const Run = Canvas.scene(Race).make({ view: drawRace })
const Menu = Canvas.scene(Pause).make({ view: drawMenu })
const Screen = Canvas.scene(WindRelay).make({
  size: [480, 160],
  view: h => [
    h.children.lobby(LobbyView),
    h.children.race(Run),
    h.children.pause(Menu),
    h.children.results(ResultsView)
  ]
})
```

## Stack and checks

1. Pipeable logic and direct sessions. Check identity, inherited configuration, service and error inference, cleanup and cold restore.
2. Direct scenes for replay, multiplayer and server execution. Migrate consumers of headless definitions. Verify offline playback, prediction, authority policies and fixtures.
3. Compose renderer children on a shared surface. Verify drawing order, repeated instances, input, asset ownership, crossfades and the four adapters.
4. Migrate remaining examples, tests and tooling. Remove the public Simulation namespace, renderer game builders and view registries. Check the whole workspace, browser and end-to-end suites.
5. Update guides, package references and release notes. Generate and verify the documentation and playable examples.

This alpha has no compatibility aliases. Multiplayer rules still target a single replicated scene. A local scene tree can join it. Deterministic stepping and execution plans stay internal.
