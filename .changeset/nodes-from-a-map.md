---
"arcadekit": minor
---

`Level.add` adds a node for each object of a map, where the editor put it and with its rotation. Every object type needs a handler, or the word `"marker"`.

```ts
const Cave = Level.define({ Coin: Schema.Struct({ points: Schema.Int }), Start: Schema.Struct({}) }, { tiles: ["Walls"] })

yield* Level.add(map, {
  Coin: (item, at) => Coin.add(item.id, { at, points: item.props.points }),
  Start: "marker"
})
```

**Breaking:** `Level.define` takes the tile layers of the map in `tiles`. A map with another tile layer does not load, and `Level.tileAt` takes only those names. An object ID with a slash or a leading `#` cannot name a node, so it is an error of the import as well. [Migration](https://arcadekit.dev/guides/migration/#levels) lists the changes.
