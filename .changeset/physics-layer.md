---
"arcadekit": minor
"@arcadekit/rapier": minor
---

Describe physics with the core and provide Rapier once, as a layer. `Session.run` and `Story.simulate` are now Effects.

**Physics.** Make a node a body with `Body2D.make`, or pass `Physics2D.define(options)` to `World.define` for the bodies of an ECS world. Neither names a solver, so games and views are plain values at the top of a module. A game with physics requires `Physics2D.Engine` or `Physics3D.Engine` from the program that runs it. Provide `Rapier2D.layer` or `Rapier3D.layer` there. A program that forgets the layer does not compile.

```ts
class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.fnUntraced(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.25) }), { x: 0, y: 3 })
    return { pose: body.pose.get }
  })
}) {}

const program = Effect.gen(function*() {
  const session = yield* Session.run(Session.local(Node.simulation(Ball)))
  yield* session.tick()
}).pipe(Effect.provide(Rapier2D.layer))
```

To move a game with physics:

1. Replace `Rapier2D.make(options)`, `Rapier2D.define(options)` and `yield* Physics2D.Engine` with `Physics2D.define(options)`.
2. Move the game and its views to the top of the module.
3. Replace `Rapier2D.layer(options)` and `physics.layer` with `Rapier2D.layer`, which takes no options.
4. Rename `"Rapier2D"` to `"Physics2D"` in the `before` and `after` of your systems.
5. Rename the type `Physics2D.Integration` to `Physics2D.Definition`.

The same steps apply to 3D. `Physics.withContacts` and `Physics.withDiagnostics` are gone. `Physics2D.Engine` is now the contract that a solver implements, so a layer of your own can replace Rapier.

**Sessions and stories.** This change is for every game. `Session.run(session)` and `Story.simulate(game)` return an Effect that opens the session or the story. Write `yield*` before the call, and turn a plain `it` test into `it.effect`. In a script with no Effect program, use `Effect.runSync(Story.simulate(game))`. The story you get stays synchronous. `Session.run` now fails with `Session.InvalidCheckpoint` for a bad `resume` or `checkpoint`. It used to throw.

**Plugins.** `Plugin.contract`, `plan.capture`, `plan.restore` and `plan.digest` are gone. Save with `session.checkpoint()` and load with `resume`. In a test, use `story.checkpoint()` and `story.restore(checkpoint)`. A save still loads only under the plugin build that wrote it.
