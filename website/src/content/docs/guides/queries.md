---
title: "Queries"
description: "A query finds the entities that have certain components and passes their data to a loop. Learn the two ways to loop, filters, sparse components, components an entity may lack, what a query writes, and change detection."
---

A **query** finds the entities that have certain components and passes their data to a loop.

## Find entities by their components

```ts
import { Component, Field, Query, System, Time } from "arcadekit";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const Velocity = Component.define("game/Velocity", {
  x: Field.f32,
  y: Field.f32,
});
const Frozen = Component.tag("game/Frozen", { storage: "sparse" });

const Moving = Query.all(Position, Velocity).pipe(
  Query.without(Frozen),
  Query.writes(Position)
);

const Movement = System.tick("game/Movement", function* () {
  const { delta } = yield* Time;
  (yield* Query.View(Moving)).each((position, velocity, entity) => {
    position.x += velocity.x * delta;
  });
});
```

A query is a value, defined once at module level. In a system, `yield* Query.View(query)` gives you a view of it for the current tick. `Query.with(Player)` narrows a query to entities that also have a component, without passing its data to the loop. `Query.without(Frozen)` excludes entities that have a component.

Both loops below work with every query, and visit entities in the same order: tables in the order they were created, and rows in ascending order.

## Choose how to loop

`each` calls a function once per entity, with an accessor for each component whose fields read and write the columns. Use it by default. An accessor belongs to the loop and reads and writes the entity the loop is at, so use it inside the function and keep the entity's id instead. One kept past a spawn, a despawn, an add or a remove, which commands make when they are applied, throws when it is read or written.

`eachChunk` passes the raw columns and a range of rows. It is three to four times faster than `each`. Use it for the few systems where speed matters.

```ts
import { Component, Field, Query, System, Time } from "arcadekit";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const Velocity = Component.define("game/Velocity", {
  x: Field.f32,
  y: Field.f32,
});
const Moving = Query.all(Position, Velocity).pipe(Query.writes(Position));

const Movement = System.tick("game/Movement", function* () {
  const { delta } = yield* Time;
  (yield* Query.View(Moving)).eachChunk((start, end, position, velocity) => {
    for (let i = start; i < end; i++) {
      position.x[i] = position.x[i]! + velocity.x[i]! * delta;
    }
  });
});
```

Under `noUncheckedIndexedAccess`, reading `position.x[i]` has the type `number | undefined`, so each read from a raw column needs a `!`. Without that compiler option, you can write `position.x[i] += velocity.x[i] * delta`. `each` needs no assertions, because its accessors return `number`. The raw path has no checked alternative.

## Read a sparse component in a raw loop

A sparse component used as query data is an ordinary accessor in `each`. In `eachChunk` it arrives as `{ columns, indexOf }`, because its rows don't line up with the table's. The last argument of `eachChunk` holds the ids of the table's rows:

```ts
import { Component, Field, Query, System, Time } from "arcadekit";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const Burning = Component.define(
  "game/Burning",
  { seconds: Field.f32 },
  { storage: "sparse" }
);
const OnFire = Query.all(Position, Burning).pipe(Query.writes(Burning));

const Burn = System.tick("game/Burn", function* () {
  const { delta } = yield* Time;
  (yield* Query.View(OnFire)).eachChunk(
    (start, end, position, burning, entities) => {
      for (let i = start; i < end; i++) {
        burning.columns.seconds[burning.indexOf(entities[i]!)]! -= delta;
      }
    }
  );
});
```

Used as a filter, with `Query.with` or `Query.without`, a sparse component needs no lookup in a raw loop. `eachChunk` is called once for each run of consecutive matching rows. A filter that splits a table into many short runs slows the loop. See [performance](performance.md).

## Take a component an entity may lack

`Query.maybe` makes a term that an entity may lack. The loop gets the component's data when the entity has it, and `undefined` when it doesn't:

```ts
import { Component, Field, Query, System } from "arcadekit";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const Scale = Component.define("game/Scale", { factor: Field.f32 });

const Drawn = Query.all(Position, Query.maybe(Scale));

const Draw = System.frame("game/Draw", function* () {
  (yield* Query.View(Drawn)).eachChunk((start, end, position, scale) => {
    if (scale === undefined) {
      for (let i = start; i < end; i++) {
        // drawn at its own size, from position.x[i]! and position.y[i]!
      }
      return;
    }
    for (let i = start; i < end; i++) {
      // drawn at scale.factor[i]!
    }
  });
});
```

- A maybe term doesn't decide which entities match. `Drawn` visits every entity with a `Position`, with a scale or without one, in the usual order.
- Whether an entity has a component is the same for its whole table. A run of `eachChunk` gets the columns or `undefined` for every row, so test it once per run, as above. In `each`, a test such as `scale?.factor` runs once per entity, which costs more in a hot loop.
- It replaces a query for each combination: `Query.all(Position, Scale)` and `Query.all(Position).pipe(Query.without(Scale))` are one query here.
- `Query.writes` takes a maybe term as it takes any other. The loop writes it where it was handed out, and only those columns count as written.
- It takes only a component stored in tables. A sparse component's presence differs from entity to entity, so read it with `world.get`, or require it in a query of its own.
- `Query.changed` and `Query.added` require what they watch, and don't take a maybe term.

## Name what a query writes

A query only reads its terms. `Query.writes(Position)` names the ones it writes, as in `Moving` above. It takes only the query's terms, and another component doesn't compile. To require a component without its data, use `Query.with`.

- For a term the query doesn't write, `each` passes an accessor whose fields can't be assigned. The compiler rejects an assignment, and at run time it throws and names the field.
- `eachChunk` types the columns of such a term as read-only, and doesn't mark their rows as written. The rows of a term it writes all count as written, because raw columns can't tell a read from a write.
- A loop that only reads a component doesn't trigger a change query that watches it. A change query can read the component it watches with `eachChunk`. A change query that also writes that component has no `eachChunk`, because the query would see its own visit as a change. Visit it with `each`.
- In an action handler, the app copies the columns of what the query writes for rollback, and no others.
- Each loop counts a component it writes as changed in every table it visits, whether or not it assigns a value. `world.hash()`, `Timeline.capture` and `Timeline.rewind` work again only on what changed, so a query that names in `Query.writes` a component it doesn't write makes each of them cost more. One that only reads costs them nothing.
- The compiler tells two components with the same fields apart by their names, which are part of their types. Above, `position.x` is writable and `velocity.x` is not, although both are `{ x, y }`.

A write forced past the compiler into the raw column of a term the query only reads, or into a relation's `target`, is seen by no change query, and no refusal undoes it. An app made with `App.make(game, { verifyFrames: true })` refuses it: `eachChunk` copies each column it hands out read-only, compares it when the loop returns, puts it back if it changed, and throws with the component and field it names. Use it in [tests](testing-by-hand.md#run-the-frame-stage-by-hand).

## Visit only what changed

A **change query** visits only the entities that something happened to since the system last ran it. `Query.changed` visits the entities whose component was written, and `Query.added` those that gained it. `Query.Removed` returns the ids of the entities that lost it.

```ts
import { Component, Field, Query, System } from "arcadekit";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const Sprite = Component.define("game/Sprite", { frame: Field.u16 });

const Born = Query.all(Sprite).pipe(Query.added(Sprite));
const Moved = Query.all(Position, Sprite).pipe(Query.changed(Position));
const Gone = Query.Removed(Sprite);

const Track = System.tick("game/Track", function* () {
  (yield* Query.View(Born)).each((sprite, entity) => {}); // added a Sprite since last run
  (yield* Query.View(Moved)).each((position, sprite) => {}); // had its Position written since
  for (const entity of (yield* Gone).read()) {
  } // lost its Sprite, or was despawned
});
```

- Each system keeps its own position in the stream of changes, and sees every change once, whatever order systems run in. A system that a condition [turned off](systems.md#run-a-system-only-when-a-condition-holds) sees nothing that changed while it was off.
- List a system that watches a component after the systems that write it in the same tick. The other order [doesn't compile](systems.md#order-systems), because the watcher would react a tick late.
- Each action handler and each plugin's `setup` has its own position too. With the storage core alone, outside an app, every caller shares one position per query.
- The first run visits every matching entity, because to a query that never ran, everything is new. A system that builds something for each entity `Query.added(Sprite)` visits therefore also covers the entities that existed before it, or that came from a save.
- An entity is visited once, however many times it was written, in the usual query order. An entity that has since lost the component, or been despawned, isn't visited.
- With several components, or `changed` and `added` together, an entity is visited when any of them applies.
- `Query.Removed` reports each removal once, oldest first, starting from the first time a reader asks. The id of a despawned entity is no longer alive.
- When nothing changed, a visit costs under 100 ns, whatever the size of the world.

Use a change query for data that changes occasionally. For a system that visits every entity every tick, use an ordinary query.

### Trigger a change query with a write

- Writes are tracked per entity: by `world.set`, by adding a component with a value, and by assigning a field in `each`. A newly added component counts as written. Reading tracks nothing.
- Every row that `eachChunk` passes of a term the query writes counts as written.
- Only watched components are tracked. Writing a component no query watches costs nothing extra.
- A system that writes what it watches sees its own writes the next time it runs.
- A refused action's writes aren't changes. They are rolled back with everything else, along with the visits its handler made.

### Keep unvisited changes across a save

`Save.make(app)` saves what change queries haven't visited, along with each system's position. A loaded game therefore reacts to the changes the saved one hadn't visited. `world.snapshot()` and the world's hash don't include them, because they belong to the readers, not the world. A plugin that only watches therefore doesn't change the hash of the game it observes. With the storage core alone, `world.saveChanges()` and `world.restoreChanges()` carry them beside a snapshot.

## Read the one entity a game has

`single()` hands out the one entity a query matches, as `each` would: an accessor for each term, then its id. A game's player, the camera's target and the boss are read this way:

```ts
import { Component, Field, Query, System } from "arcadekit";

const Position = Component.define("game/Position", {
  x: Field.f32,
  y: Field.f32,
});
const Player = Component.tag("game/Player");

const Players = Query.all(Position).pipe(
  Query.with(Player),
  Query.writes(Position)
);

const Wrap = System.tick("game/Wrap", function* () {
  const [position, player] = (yield* Query.View(Players)).single();
  if (position.x > 100) {
    position.x = 0;
  }
});
```

- It throws when the query matches no entity, or more than one, and the error names the query and how many it matched. A game that may have none checks `count()` first.
- Its accessors write as those of `each` do, and only what `Query.writes` names. They are the view's own, and read and write the entity until the world's entities change, when the system's commands are applied: read them in the system that asked, and ask again in the next. After the change, reading or writing one throws.
- A change query throws, since it has no one entity.
- A tag is not a term, since it has no data: `Query.all(Position, Player)` doesn't compile. Require it with `Query.with`, as above, or take it as `Query.maybe(Player)` to be told whether an entity has it.

## Reach a few entities by their ids

`rows()` hands out the view's entities by row, with a row by id. A system that touches a few entities of many, such as a blast that hits the enemies a [spatial index](overlaps.md#find-who-is-near-a-place) found, reads and writes them this way:

```ts
import { Component, Field, Query, Singleton, Spatial, System } from "arcadekit";

const Enemy = Component.define("game/Enemy", { x: Field.f64, z: Field.f64 });
const Health = Component.define("game/Health", { hp: Field.f64 });
const Crowd = Singleton.define(
  "game/Crowd",
  { near: Field.transient<Spatial.Index>() },
  { near: undefined }
);

const Placed = Query.all(Enemy);
const Horde = Query.all(Enemy, Health).pipe(Query.writes(Health));

const Blast = System.tick("game/Blast", function* () {
  const crowd = yield* Singleton.Write(Crowd);
  crowd.near ??= Spatial.make({ cell: 2 });
  const { near } = crowd;
  Spatial.rebuild(near, yield* Query.View(Placed), "x", "z");
  const horde = (yield* Query.View(Horde)).rows();
  const { hp } = horde.columns(Health);
  const found: number[] = [];
  const count = Spatial.within(near, 0, 0, 3, found);
  for (let i = 0; i < count; i++) {
    const row = horde.rowOf(near.entities[found[i]!]!);
    if (row !== -1) {
      hp[row]! -= 5;
    }
  }
});
```

- The rows are those of the one table that holds the query's entities. `count` is how many there are, `entities[row]` is a row's id, and `rowOf(entity)` is an entity's row, or -1 when it isn't one of them: despawned, or in another table.
- `columns(component)` hands out a term's columns, indexed by row, as `eachChunk` does: read-only for a term the query only reads. A lookup and a write make no object, where `world.get` and `world.set` make one per call and cost about ten times as much.
- Like `eachChunk`, `rows()` can't tell which rows were written, so every row counts as written for a change query that watches a term the query writes.
- The rows are the view's own, and hold until the world's entities change, when the system's commands are applied: read them in the system that asked, and ask again in the next. A spawn or a despawn the system queues waits until then, and so do the rows. After the change, reading them throws.
- It throws when the entities are in more than one table, as when some of them have a component the others don't. Give them all the same components, or narrow the query with `Query.without`. A table left with none of them doesn't count. It also throws for a change query, and for a query that names a sparse component, whose matches are only some of a table's rows.

## What a view has

`yield* Query.View(query)` gives a view of a query, and so does `yield* app.read(Query.View(query))` outside the game, in a test or a tool:

| Member | What it does |
| --- | --- |
| `each(fn)` | Calls `fn` for each entity, with an accessor for each term and then its id |
| `eachChunk(fn)` | Calls `fn` for each run of rows, with the raw columns |
| `single()` | Returns the accessors and the id of the one entity the query matches, and throws for none or several |
| `rows()` | Returns the entities by row: their count, their ids, a row by id and each term's columns. See [above](#reach-a-few-entities-by-their-ids) |
| `count()` | Counts the matching entities without visiting them. For a change query, the ones left to visit |
| `entities()` | Returns the ids, in the order a loop visits them. For a change query, it counts as a visit |
| `pointingAt(relation, target)` | Narrows `each` and `eachChunk` to the entities that point at `target`. See [relations](relations.md#visit-the-entities-that-point-at-a-target) |

`app.read` takes a query that only reads. A query with `Query.writes`, `Query.changed` or `Query.added` doesn't compile there, and neither does `Query.Removed`, because what they write and visit belongs to the game.

## Read more

- [`Query`](/reference/arcadekit/Query) in the API reference, and the cost of each loop in [performance](performance.md).
