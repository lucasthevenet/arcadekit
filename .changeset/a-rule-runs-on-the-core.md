---
"arcadekit": minor
---

A rule function typed for what a system hands it runs on the storage core alone, with no cast. The core's `World` is a `WritingWorld`: it has `placed(id)`, and `world.singleton(Score)` is a `Singleton.Write`. The core's `CommandBuffer` is a `Spawning`, since an `Entity`, which its `spawn` returns, is a `Spawned` id too.

```ts
const world = new World();
const commands = new CommandBuffer(world);
strike(world, commands, world.singleton(Score), target); // typed WritingWorld, Spawning, Singleton.Write
```

**Breaking**

- `placed(world, id)` is gone from `arcadekit/Ecs`. Write `world.placed(id)`.
