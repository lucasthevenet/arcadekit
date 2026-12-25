---
"arcadekit": minor
---

Give an entity a scene of its own. A scene can live in the ECS world of a scene above it, so the body, the rules and the end of a car, an enemy or a shot are in one file.

```ts
const Shell = Scene.simulation({
  name: "Shell", key: Schema.Int, props: Muzzle, within: space, parts: Body.parts, accepts: [Physics2D.Contact]
})
const ShellLogic = Shell.logic({
  parts: ({ props }) => Body.at(round, props),
  on: { Contact: ($, { b }) => $.tell(b, new Damage({ points: 1 })).free() }
})
```

- **A place in a world.** `within` names the world and `parts` the components. `$.parts` reads the entity and `$.put` changes it. What `step` puts moves the entity in the same tick. A view reads `h.parts`, and `h.lerp` passes the parts second.
- **Collections.** `Scene.many(ShellLogic)` in `children` holds scenes that come and go. `$.spawn(Shell, props)` adds one from any scene below, and `$.free()` ends it. They are saved, rolled back and replayed.
- **Whoever is there.** `$.tell(entity, message)` reaches the scene that lives at an entity, if it accepts the message. A contact is heard by the scenes of both bodies.
- **Tests.** `Story.ground(world)` runs one entity without its match. `story.parts(Scene, key)` and `story.spawned(Scene)` read it.

A scene with `key: Schema.Int` now gets numbers from `$.key`, `$.all` and `$.from`, and `$.get(Mob, 3)` finds the member. Before, they were text, and that read found nothing.

[Build a game from entities](https://arcadekit.dev/guides/entities/) builds a small derby this way.
