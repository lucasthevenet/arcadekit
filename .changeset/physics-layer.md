---
"arcadekit": minor
"@arcadekit/rapier": minor
---

Describe physics with the core and provide Rapier once, as a layer. `Session.run`, `Story.simulate` and `Story.scene` are now Effects.

**Physics.** `Physics2D.define(options)` and `Physics3D.define(options)` return what `World.define` needs. They name no solver, so scenes, logic and views can be plain values at the top of a module. A scene with physics requires `Physics2D.Engine` or `Physics3D.Engine` from the program that runs it. Provide `Rapier2D.layer` or `Rapier3D.layer` there. A program that forgets the layer does not compile.

```ts
const physics = Physics2D.define({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
const Drop = Scene.simulation({ name: "Drop", world: World.define(physics) })
const DropLogic = Drop.logic({ init: () => ({}) })

const program = Effect.gen(function*() {
  const session = yield* Session.run(Session.local(DropLogic))
  yield* session.tick()
}).pipe(Effect.provide(Rapier2D.layer))
```

To move a game with physics:

1. Replace `Rapier2D.make(options)`, `Rapier2D.define(options)` and `yield* Physics2D.Engine` with `Physics2D.define(options)`.
2. Move the scene, its logic and its views to the top of the module.
3. Replace `Rapier2D.layer(options)` and `physics.layer` with `Rapier2D.layer`, which takes no options.
4. Rename `"Rapier2D"` to `"Physics2D"` in the `before` and `after` of your systems.
5. Rename the type `Physics2D.Integration` to `Physics2D.Definition`.

The same steps apply to 3D. `Physics.withContacts` and `Physics.withDiagnostics` are gone. `Physics2D.Engine` is now the contract that a solver implements, so a layer of your own can replace Rapier.

**Sessions and stories.** This change is for every game. `Session.run(child)`, `Story.simulate(logic)` and `Story.scene(logic, options)` return an Effect that opens the session or the story. Write `yield*` before the call, and turn a plain `it` test into `it.effect`. In a script with no Effect program, use `Effect.runSync(Story.simulate(logic))`. The story you get stays synchronous. `Session.run` now fails with `Session.InvalidCheckpoint` for a bad `resume` or `checkpoint`. It used to throw.

**Plugins.** `Plugin.contract`, `plan.capture`, `plan.restore` and `plan.digest` are gone. Save with `session.checkpoint()` and load with `resume`. In a test, use `story.checkpoint()` and `story.restore(checkpoint)`. A save still loads only under the plugin build that wrote it.

**Types.** `Scene.ServicesOf<typeof Logic>` names the services that a logic needs from its program.

Checkpoints and recordings of a scene with physics from earlier versions do not load. Those of other scenes do.
