---
"arcadekit": minor
---

`Setting.update(setting, f)` sets a setting to what `f` makes of its value, read from the store just before, so a record is merged with what is kept. `Browser.settings` takes a `prefix` for its keys and `cache: false`:

```ts
const Best = Setting.define(
  "save",
  Schema.Record(Schema.String, Schema.Number),
  {}
);

Effect.gen(function* () {
  // Over what another tab kept since, under the `mygame/save` a game kept before.
  yield* Setting.update(Best, (best) => ({ ...best, knight: 4 }));
}).pipe(
  Effect.provide(
    Setting.layer(Browser.settings("mygame", { prefix: "mygame/" }))
  )
);
```

- `Setting.update` reads past the memory of `Browser.settings`, so it sees what another tab of the site kept since the first read. It fails with `Setting.Invalid`, as a read does, when what is kept isn't JSON or the schema doesn't take it, without calling `f`, and as `Setting.set` does for the value `f` makes.
- `Setting.StoreShape` has an optional `fresh(key)`, which reads a store past its memory. `Setting.update` reads with it, and with `get` when a store has none.
- `Browser.settings(name, { prefix })` keeps each setting under `<prefix><key>`, in place of `<name>/setting/<key>`, and `Browser.settings(name, { cache: false })` reads the storage each time.

Nothing breaks.
