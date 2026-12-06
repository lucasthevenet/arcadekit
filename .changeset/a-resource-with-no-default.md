---
"arcadekit": minor
---

`Resource.required` makes a resource with no default, such as content a game loads before a run. The tick, a handler and a plugin's `setup` read it with `yield*`, as they read any resource. `App.make`, `Test.make`, `Replay.verify` and every other maker require it, as `Resource.Unprovided` with its key, and don't compile to run until a layer provides it:

```ts
const Content = Resource.required<GameContent>()("game/Content");

const Roster = System.tick("game/Roster", function* () {
  const { heroes } = yield* Content;
});

const made = App.make(game).pipe(
  Effect.provide(Resource.layer(Content, loaded))
);
```

A plugin's `layer` may provide it instead, with `Resource.layer(Content, loaded)`, and then the game requires nothing from outside, and a recording of it verifies with no layer provided. A layer of one required resource doesn't provide another. Nothing breaks.
