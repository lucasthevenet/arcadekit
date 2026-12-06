---
title: "Linking entities with relations"
description: "A relation is a component that points at another entity and stays consistent when that entity is despawned: a parent and its children, a target, an owner."
---

A **relation** is a component that points at another entity, its `target`, and stays consistent when that entity is despawned. A parent and its children, a target, and an owner are relations. Use a relation, not a bare `Field.entity`, for any reference that must never dangle. [Components](components.md) covers components in general.

## Link one entity to another

```ts
import {
  Action,
  Commands,
  Component,
  EntityId,
  Field,
  Plugin,
  World,
} from "arcadekit";
import { Effect, Schema } from "effect";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const ChildOf = Component.relation("scene/ChildOf", {
  onTargetDespawn: "despawn", // a child is despawned with its parent
});
const Targets = Component.relation("ai/Targets", {
  onTargetDespawn: "remove", // whoever aimed at it now aims at nothing
  storage: "sparse",
  fields: { since: Field.f32 }, // fields of its own, beside the target
});

// A tank with a turret on it.
const setup = Effect.gen(function* () {
  const commands = yield* Commands.spawns(Position, ChildOf);
  const tank = commands.spawn(Position.of({ x: 0, y: 0 }));
  commands.spawn(Position.of({ x: 0, y: 1 }), ChildOf.of({ target: tank }));
});

// Moves the turret onto the truck, then scraps the truck.
const Swap = Action.define("game/Swap", {
  payload: Schema.Struct({ turret: EntityId, truck: EntityId }),
});
const swap = Action.handler(Swap, function* ({ turret, truck }) {
  const world = yield* World;
  const commands = yield* Commands.spawns(ChildOf);
  const tank = world.get(turret, ChildOf)?.target; // its parent
  if (tank !== undefined) {
    world.sources(tank, ChildOf); // the tank's children
  }
  commands.add(turret, ChildOf.of({ target: truck })); // a new parent
  commands.despawn(truck); // despawns the turret too, and everything attached to it
});

export const Rules = Plugin.make("game/Rules", { handlers: [swap], setup });
```

- `world.sources(target, ChildOf)` returns the entities that point at a target, ordered by index. The world tracks these links, so neither this call nor a despawn scans other entities. It takes a relation, and any other component doesn't compile.
- To change a target, add the relation again. `target` is read-only in `each`, in `world.set` and in its raw column, so an assignment to it doesn't compile. A relation's own fields are written like any others.
- A relation requires a live target. Given bare, as `ChildOf` and not `ChildOf.of({ target })`, it doesn't compile, on `Commands`, on `Entities` or on the world. Given a target that is already despawned, the relation's `onTargetDespawn` applies at once. With `"despawn"`, the entity doesn't survive the call, and with `"remove"`, the relation isn't added.
- An entity has one target per relation. For a different kind of link, define a different relation.
- In a system, add, remove and retarget relations through `Entities` or `Commands`, like any other structural change. In an action handler, use `Commands`.

## Visit the entities that point at a target

```ts
import { Component, Field, Query, System } from "arcadekit";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const ChildOf = Component.relation("scene/ChildOf", {
  onTargetDespawn: "despawn",
});
const Parents = Query.all(Position).pipe(Query.without(ChildOf));
const Children = Query.all(Position, ChildOf).pipe(Query.writes(Position));

// Each child sits one unit above its parent.
export const Follow = System.tick("Follow", function* () {
  const children = yield* Query.View(Children);
  (yield* Query.View(Parents)).each((parent, entity) => {
    children.pointingAt(ChildOf, entity).each((position) => {
      position.x = parent.x;
      position.y = parent.y + 1;
    });
  });
});
```

- `view.pointingAt(ChildOf, target)` narrows a query's view to the entities that point at `target`, and its `each` and `eachChunk` hand them their components as the view's own loops do. Finding them doesn't look at any other entity.
- They are visited in the order every loop of the view visits, tables in creation order and rows ascending, and not in order of index as `world.sources` returns them. They are the entities of `world.sources(target, ChildOf)` that the query matches.
- The relation is one of the query's terms, and any other doesn't compile. A target that is not alive has nobody pointing at it.
- A change query, made with `Query.changed` or `Query.added`, can't be narrowed, and `pointingAt` throws. Read the relation's `target` in its loop instead.
- Use `world.sources` for the ids alone, outside a loop.

## Choose what happens when a target is despawned

- `onTargetDespawn` sets what happens to the entities that point at a target when the target is despawned. `"despawn"` despawns them too, along with whatever points at them, at any depth. `"remove"` removes the relation from them and leaves them otherwise untouched.
- Either way, nothing is left pointing at a despawned entity, so a stale id can never be read as a live one. A plain `Field.entity` gets no such guarantee. It holds whatever id was written, or `Entity.none` where it points at nothing, and reads as an `Entity.Ref`, which the world's calls take only once `world.live` has turned it back into an entity.
- A despawn follows relations in order of name, and the entities that point at a target in order of index. The same world therefore always loses the same entities in the same order.
- In a system or a handler, `commands.despawning(entity)` is true of an entity that a queued despawn takes with it, at any depth. It reads who points at whom from the world, and not from the queue, so a relation queued before the despawn counts once the commands are applied: in `swap` above, `commands.despawning(turret)` is false after `commands.despawn(truck)`, though the turret goes with the truck.

## Query, watch and save a relation like a component

In every other way, a relation is a component. It is stored in tables or a sparse set, read in queries, watched with `Query.added` and `Query.Removed`, saved in snapshots and included in the hash. The world derives the links between entities from it, and rebuilds them when it loads a snapshot. Loading refuses a snapshot with a relation that points at no entity.

## Read more

- [`Component`](/reference/arcadekit/Ecs#component) in the API reference.
