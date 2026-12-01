---
title: "Vectors and overlaps"
description: "Vec2 measures and scales two-dimensional vectors in a loop, Overlap tells whether circles and boxes touch, Overlap.pairs finds every bullet that meets an enemy, and Spatial finds who is near a place."
---

An **overlap** is two shapes that touch. `Overlap` tests circles and boxes, and finds every pair of entities of two queries whose shapes touch, such as the bullets that meet an enemy. `Vec2` is the arithmetic of a direction or a speed in two dimensions. Both are plain functions, made to be called inside a loop of the tick: they allocate nothing, and give the same answer on every machine. `Spatial` finds who is near a place among many entities, many times a tick.

## Move at the same speed in every direction

```ts
import {
  Component,
  Field,
  Query,
  System,
  Time,
  Transform2d,
  Vec2,
} from "arcadekit";

const Stick = Component.define("game/Stick", { x: Field.f32, y: Field.f32 });
const Velocity = Component.define("game/Velocity", {
  x: Field.f32,
  y: Field.f32,
});

const Steered = Query.all(Velocity, Stick).pipe(Query.writes(Velocity));
const Moving = Query.all(Transform2d.Position, Velocity).pipe(
  Query.writes(Transform2d.Position)
);

export const Steer = System.tick("game/Steer", function* () {
  (yield* Query.View(Steered)).each((velocity, stick) => {
    Vec2.clampLength(velocity, stick.x * 5, stick.y * 5, 5);
  });
});

export const Move = System.tick("game/Move", function* () {
  const { delta } = yield* Time;
  (yield* Query.View(Moving)).each((position, velocity) => {
    position.x += velocity.x * delta;
    position.y += velocity.y * delta;
  });
});
```

A function that makes a vector writes it into its first argument, any object with an `x` and a `y`. Given the row of a query, it writes the component, as `Vec2.clampLength` writes `Velocity` here: a stick pushed into a corner moves the entity no faster than one pushed straight up.

| Function | Returns |
| --- | --- |
| `Vec2.length(x, y)` | The length of the vector |
| `Vec2.distance(ax, ay, bx, by)` | The distance between two points |
| `Vec2.normalize(out, x, y)` | `out`, set to length 1 in the direction of `(x, y)`, or `(0, 0)` |
| `Vec2.clampLength(out, x, y, max)` | `out`, set to `(x, y)` shortened to `max` if it is longer |

## Test two shapes

```ts
import { Overlap } from "arcadekit";

Overlap.circles(0, 0, 1, 1.5, 0, 0.5); // true: centres 1.5 apart, radii 1 and 0.5
Overlap.boxes(0, 0, 2, 1, 3, 0, 1, 1); // true: half widths 2 and 1, 3 apart
Overlap.circleBox(0, 4, 1, 0, 0, 2, 2); // false: the circle stops 1 above the box
```

Each test takes the shapes as numbers: a circle as its centre and its radius, a box as its centre, its half width and its half height. Shapes touch when they share a point, so circles whose edges meet touch. A box has its sides along the axes.

## Find every bullet that hits an enemy

```ts
import {
  Commands,
  Component,
  Field,
  Overlap,
  Query,
  System,
  Transform2d,
  World,
} from "arcadekit";

const Bullet = Component.tag("game/Bullet");
const Enemy = Component.define("game/Enemy", { hp: Field.i32 });

const Bullets = Query.all(Transform2d.Position, Overlap.Circle).pipe(
  Query.with(Bullet)
);
const Enemies = Query.all(Transform2d.Position, Overlap.Circle, Enemy);

export const Hit = System.tick("game/Hit", function* () {
  const world = yield* World.writes(Enemy);
  const commands = yield* Commands;
  Overlap.pairs(
    commands,
    yield* Query.View(Bullets),
    yield* Query.View(Enemies),
    (_bullet, enemy) => {
      const hp = world.get(enemy, Enemy)!.hp - 1;
      world.set(enemy, Enemy, { hp });
      return hp > 0 ? "first" : "both";
    }
  );
});
```

A shape is a component beside `Transform2d.Position`: `Overlap.Circle` gives a `radius`, and `Overlap.Box` a `halfWidth` and a `halfHeight`, centred on the position. Each query given to `Overlap.pairs` starts with the position, then the shape, then any terms of its own. A query of other terms doesn't compile.

`Overlap.pairs` calls the callback for every pair of an entity of the first query and an entity of the second whose shapes touch, and the callback returns what to despawn: `"first"`, `"second"`, `"both"` or `"neither"`. An entity queued to despawn takes part in no later pair of the call, whether the callback returned it or despawned it with `commands.despawn`, and so does an entity that a [relation](relations.md) despawns with it, such as the turret on a truck that a bullet destroyed. Here a bullet is spent on the first enemy it reaches, and an enemy two bullets reach in one tick takes one hit for each, and dies once.

- Pairs come in the order of the first query's entities, and for each, of the second's, so a replay hits the same enemies.
- Where the entities are is read once, when the call begins.
- It tests every pair: about 2.5 ms for a thousand bullets against a thousand enemies. Keep the two queries to what can touch, with a tag or `Query.without`, or ask a [spatial index](#find-who-is-near-a-place) for each bullet.
- Shapes ignore `Transform2d.Rotation` and `Transform2d.Scale`.

## Find who is near a place

A horde asks who is near many times a tick: each enemy keeps apart from the others, a weapon aims at the nearest, a shot hits what it reaches. A `Spatial.Index` puts each entity of a query in a square cell of the plane, and a query looks only in the cells its circle covers.

```ts
import {
  Component,
  Field,
  Query,
  Singleton,
  Spatial,
  System,
  Transform2d,
} from "arcadekit";

const Enemy = Component.tag("game/Enemy");

const Crowd = Singleton.define(
  "game/Crowd",
  { near: Field.transient<Spatial.Index>() },
  { near: undefined }
);

const Enemies = Query.all(Transform2d.Position).pipe(Query.with(Enemy));
const Pushed = Enemies.pipe(Query.writes(Transform2d.Position));

export const KeepApart = System.tick("game/KeepApart", function* () {
  const crowd = yield* Singleton.Write(Crowd);
  crowd.near ??= Spatial.make({ cell: 2 });
  const near = crowd.near;
  Spatial.rebuild(near, yield* Query.View(Enemies), "x", "y");
  const found: number[] = [];
  (yield* Query.View(Pushed)).each((position, self) => {
    const count = Spatial.within(near, position.x, position.y, 1, found);
    for (let i = 0; i < count; i++) {
      const row = found[i]!;
      if (near.entities[row] !== self) {
        position.x += (position.x - near.x[row]!) * 0.1;
        position.y += (position.y - near.y[row]!) * 0.1;
      }
    }
  });
});
```

`Spatial.rebuild` reads where every entity of the query is, from two number fields of its first term. Here they are `"x"` and `"y"` of `Transform2d.Position`. A game in three dimensions on the ground gives `"x"` and `"z"` of `Transform3d.Position`.

`Spatial.within` writes the rows of the index whose entity is within the radius to `found`, and returns how many it wrote. A row's entity is `near.entities[row]`, and where the entity was at the rebuild is `near.x[row]` and `near.y[row]`. A move in the loop changes none of them, so every enemy here is pushed by where the others were when the tick began.

- The index is a cache of the world. Rebuild it in each tick before the tick asks it, and keep it in a `Field.transient` field of a singleton. No save holds it and the hash leaves it out. After a load the field is `undefined`, and `??=` makes the index again.
- The rows come in an order that depends only on where the entities are and on their ids, so every peer and every replay finds them in the same order. The order goes cell by cell, and is not nearest first. An entity finds itself.
- Give `Spatial.within` the same array each time, and a query allocates nothing.
- A row of the index is not a row of a table. To write what a query found, such as the health of each enemy a shot reaches, find each entity's row in the view's [rows](queries.md#reach-a-few-entities-by-their-ids) with `rowOf`.
- Make a cell as wide as the circle most queries ask about, twice its radius. Such a circle covers four cells at most. A query looks in every cell of the square around its circle, so a far wider circle looks in many more.
- Among 2,000 entities on 100 by 100, in cells of 4, a rebuild takes about 130 µs, and 2,000 queries of a radius of 2 take about 340 µs. Testing every entity for each query takes 5.3 ms.
