---
"arcadekit": minor
"@arcadekit/rapier": minor
---

Define what an entity does as you define a scene. A behavior holds its state and its rule, an entity lists what it has, and a scene lists its entities.

```ts
const Spin = Behavior.make("Spin", {
  state: { rate: Field.f32(1) },
  write: { heading: Heading },
  step: ({ state, heading, dt }) => { heading.angle += state.rate * dt }
})
const Coin = Entity.make("Coin", { has: { at: Position, heading: Heading, spin: Spin.with({ rate: 3 }) } })
const Room = Scene.simulation({ name: "Room", entities: [Coin] })
```

- A behavior hears messages, input, its own timers and what its body touches in `on`, as a scene does. A rule that only one kind of entity has goes into its definition.
- An entity without a component that its behavior needs does not compile. Neither do two unordered writers, a message that the scene ignores and a body without a solver.
- `System.make` keeps rules over many entities. `Story.entity` tests one entity alone.
- `Prefab`, `World.define`, `Phase` and `arcadekit/ecs` are gone, and `Behavior` of `arcadekit/ai` is now `BehaviorTree`. Checkpoints and recordings of scenes with entities from earlier versions do not load.

The [migration guide](https://arcadekit.dev/guides/migration/#entities) lists every name.
