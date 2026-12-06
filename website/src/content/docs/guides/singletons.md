---
title: "Singletons"
description: "A singleton is data that exists once per world, such as the score. Learn how to define one, read and write it, and how saves treat it."
---

A **singleton** is data that exists once per world, such as the score, whose turn it is, or the current level. Its fields are [component fields](components.md#choose-a-field-type), of the same types, and the third argument of `Singleton.define` is its initial value. `yield* Singleton.Read(Score)` gives you the world's value to read. `yield* Singleton.Write(Score)` gives the same value with fields you can assign. Only the simulation can ask for it: a system of the tick, an action handler or a plugin's `setup`.

```ts
import { Field, Plugin, Singleton, System } from "arcadekit";

const Score = Singleton.define(
  "game/Score",
  { points: Field.i32 },
  { points: 0 }
);

const Bonus = System.tick("game/Bonus", function* () {
  const score = yield* Singleton.Write(Score);
  score.points += 1;
});

const Rules = Plugin.make("game/Rules", {
  systems: [Bonus],
});
```

A singleton whose every field holds an initial of its own, as a `Field.json`, `Field.schema` or `Field.ref` field does, can leave out the third argument. It then starts at its fields' initials:

```ts
import { Field, Singleton } from "arcadekit";

const Visited = Singleton.define("game/Visited", {
  rooms: Field.json<readonly string[]>(["hall"]),
});
```

A number field, an `array`, a `bool`, an `entity` and a `transient` field hold no initial of their own, and neither does a `json` field whose type takes `undefined`. A singleton with any of them gives its initial value, or it doesn't compile.

A singleton lives in the world, so it is saved, hashed, and restored when an action is refused.

- Until it is first written, it holds its initial value and is neither saved nor hashed. Reading it changes neither the hash nor a save, so a plugin that only reads a singleton doesn't change the hash of the game it observes. `Timeline.contents` and `Timeline.difference` show it from its first read.
- Loading a save in which a singleton was never written gives it the initial value of the build that loads it.
- Its name is one of the world's component names, and a save finds it by that name. To rename it, give a [migration](migrating-saves.md#change-a-save) a `Migrate.rename` of it, as for a component. A field added, removed, reordered or widened loads with no migration, as a component's does.
- No entity can have it, and no query visits it. Spawning or adding it throws.

## Hold an array of numbers

A singleton can hold a [`Field.array`](components.md#choose-a-field-type), such as a stage's ground of 101 by 101 heights that a test or a lesson stages for itself. Its value's field is the world's own typed array, which a system writes in place.

```ts
import { Field, Singleton, System } from "arcadekit";

const Ground = Singleton.define(
  "game/Ground",
  { heights: Field.array(Field.f64, 101 * 101) },
  { heights: new Float64Array(101 * 101) }
);

const Flood = System.tick("game/Flood", function* () {
  const heights = (yield* Singleton.Write(Ground)).heights;
  for (let i = 0; i < heights.length; i++) {
    heights[i] = Math.max(heights[i]!, -1);
  }
});
```

- `Singleton.Write` counts a singleton with an array field as written when it is asked for, so that what is then written in place is saved, hashed and rewound. Ask for it in each tick that writes it, and with `Singleton.Read` where the code only reads it. `Singleton.Read` hands out the same numbers, typed so that an assignment to one doesn't compile. A write through them is missed by the hash, a rewind and a refused action's rollback.
- Assigning the field an array copies its numbers in: `ground.heights = staged` stages a whole ground.
- A hash and a captured moment take the whole singleton again each tick it is written, so keep numbers that change every tick out of a singleton that holds a large array.

A [`Resource`](plugins.md#configure-a-plugin-with-a-resource) is the other kind of single value. It is configuration, such as gravity, with a default that a layer can override, or with no default and a layer that provides it. It isn't game state, and isn't saved.

## Read more

- [`Singleton`](/reference/arcadekit/Singleton) in the API reference.
