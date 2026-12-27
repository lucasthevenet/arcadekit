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

`Level.world` streams a world in sections around the players. The library asks for the maps, loads them on the authority and keeps a node for each section that is near.

```ts
const Land = Level.world("Land", Cave, { mine: { bounds, map: Level.asset(Cave, "tiled", "/land/mine.tmj") } })

// In `make` of the game
const sections = yield* Land.stream("Sections", Section, { around })

const Game = Node.simulation(World, { emits: [Land.Wanted], accepts: [Land.Arrived] })
Room.open(Game, { name: "land", policies: [Land.load(Game)] })
```

What an authority tells a game is now spread over several ticks when one packet cannot hold it. It ended the match before.

**Breaking:** `Partition` and `Region` are gone, and `Level.world` takes their place. `Level.define` takes the tile layers of the map in `tiles`. A map with another tile layer does not load, and `Level.tileAt` takes only those names. An object ID with a slash or a leading `#` cannot name a node, so it is an error of the import as well. [Migration](https://arcadekit.dev/guides/migration/#levels) lists the changes.
