---
"arcadekit": patch
---

`commands.despawning(entity)`, and `CommandBuffer.despawning` of `arcadekit/Ecs`, is true of an entity that a queued despawn takes with it through a relation whose `onTargetDespawn` is `"despawn"`, at any depth, as applying the commands despawns it. Before, it was false until the commands were applied, so `Overlap.pairs` still paired a turret whose truck the callback had despawned, and a later bullet hit it. It is true too of an entity that a command queued after the despawn spawns or adds with such a relation to one that goes.

Who points at whom is read from the world, and not from the queue: a relation that a command queued before the despawn adds, points elsewhere or removes counts once the commands are applied.

Nothing a game writes changes. The first `commands.despawning` after a despawn is queued works out what the queued despawns take, as `World.despawn` finds it, and each later one is a lookup. Commands that nobody asks cost what they did.
