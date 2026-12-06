---
"arcadekit": minor
---

`State.scoping` pipes on `Entities.spawns` as it does on `Commands.spawns`, so a hook that spawns at once names its scope once:

```ts
const Begin = State.onEnter(Phase, "playing", "game/Begin", function* () {
  const entities = yield* Entities.spawns(Rock, Position).pipe(
    State.scoping(Phase, "playing")
  );
  const rock = entities.spawn(Rock, Position.of({ x: 1, z: 0 }));
});
```

`entities.add` and `entities.remove` return whether they changed the entity, as `entities.despawn` does. `add` returns false when the entity is gone or a relation's target is, and `remove` when the entity is gone or didn't have the component.

`commands.despawning` no longer gives a stale answer after the world's entities change. Once it had been asked, a relation that `Entities` then added to an entity that goes, or removed from one, was not counted until the commands were applied. Nothing breaks.
