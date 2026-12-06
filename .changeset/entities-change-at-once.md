---
"arcadekit": minor
---

`Entities` changes which entities exist at once, where `Commands` queues the change until the system finishes. A setup, a hook or a system that spawns through `Entities` reads the entity back on its next line, with `world.get` or a query, and places more by it. `Entities.spawns` names what it spawns and adds, as `Commands.spawns` does, so a system that watches one is ordered after it. A plain function takes the entities as `ChangingEntities<N>`.

```ts
const Level = Plugin.make("game/Level", {
  setup: Effect.gen(function* () {
    const entities = yield* Entities.spawns(Rock, Shrine, Position);
    entities.spawn(Rock, Position.of({ x: 2, y: 0 }));
    entities.spawn(Rock, Position.of({ x: 5, y: 0 }));
    const beside: number[] = [];
    (yield* Query.View(Rocks)).each((rock) => {
      beside.push(rock.x + 1);
    });
    for (const x of beside) {
      entities.spawn(Shrine, Position.of({ x, y: 0 }));
    }
  }),
});
```

A loop can't change the world under itself, so `Entities` throws inside one. The loop queues on `Commands`, and `entities.applyCommands()` after the loop applies what is queued, for the same system to read back. An action's handler that requires `Entities` doesn't compile, since a refusal could not take back a change made at once. Nothing breaks.
