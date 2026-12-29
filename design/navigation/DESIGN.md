# Grid paths for a unit: say its radius, and get straight lines

Status: **built.** This is the core part of I7 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973), and [the guide](../../apps/docs/src/content/docs/guides/navigation.mdx) teaches it. "Today" below is 821b08b. [`check.ts`](check.ts) tries to break it.

## In short

1. `Nav.start`, `Nav.findPath` and `Nav.walkable` take a last argument on a grid: the unit, `{ radius: 0.4 }`.
2. With a unit, a path is straight lines that a disc of that radius has room for. Without one, it lists every cell, as today.
3. A unit starts wherever it stands, also between two cells.
4. A line never costs more than the cells that it replaces, so it does not cut through a swamp that the search went around.
5. A mesh takes no unit. Its author leaves room for the radius, as today and as in Godot.

One option does both halves of I7, because straight lines are not safe without a radius. A path of cells has room for every unit up to a radius of 0.5. A straight line between two of those cells may not.

## What a game writes

```ts
const map = Nav.grid(rows)
const body = { radius: 0.4 }

class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.fn(function*({ start, goal }: { readonly start: Vec2.Vec2; readonly goal: Vec2.Vec2 }) {
    const position = yield* Node.state(start)
    const next = yield* Node.state(0)
    const route = yield* Node.state<Nav.Search>(Nav.start(map, start, goal, body), { schema: Nav.searchSchema })

    yield* Node.process(Effect.gen(function*() {
      yield* route.update(search => Nav.advance(search, 8))
      const found = yield* route.get
      if (found._tag !== "Found") return
      const step = Steering.follow(yield* position.get, found.path, yield* next.get, 3 * (yield* Node.delta))
      yield* position.set(step.position)
      yield* next.set(step.next)
    }))
    return {
      position: position.get,
      // From wherever it stands. No rounding, and no walk back to the middle of a cell.
      go: (to: Vec2.Vec2) => Effect.andThen(
        Effect.flatMap(position.get, at => route.set(Nav.start(map, at, to, body))), next.set(0))
    }
  })
}) {}
```

| A game wants | It writes |
| --- | --- |
| Steps from cell to cell, as in a board game | `Nav.start(map, from, to)`, as today |
| Straight lines for a small unit | `Nav.start(map, from, to, { radius: 0.4 })` |
| A tank on the same map | `Nav.start(map, from, to, { radius: 1.2 })` |
| To know if the tank can be sent to a cell | `Nav.walkable(map, cell, { radius: 1.2 })` |

## Every name that is new or changed

```ts
/** The size of what moves, in cells. */
type Unit = { readonly radius: number }

function start(surface: Grid, from: Vec2, to: Vec2, unit?: Unit): Search
function start(surface: Surface, from: Vec2, to: Vec2): Search
// findPath and walkable gain the same overload.

// Searching gains one optional field, also in Nav.searchSchema.
readonly unit?: Unit
```

Nothing else in `Nav` changes, and neither does `Steering`.

## The rules

| Rule | Exact meaning |
| --- | --- |
| Room | The unit is a disc around its position. It overlaps no blocked cell, and its center touches none. Its side may touch a wall, so a radius of 0.5 passes a corridor of one cell. All that is outside the map is a wall |
| Search | It visits a cell if the disc fits on its center, and takes a step if the disc fits on the way. Up to a radius of 0.5 these are the cells and steps of today. With a unit it always takes diagonal steps, so `diagonal` is only for units that go from cell to cell |
| Lines | A line replaces cells if the disc has room on all of it, if it costs no more than they do, and if it enters no cell between its ends that costs more than the cheapest of them |
| `cost` | For a unit, the length of its path times the cost of the ground under its center. On ground of cost 1 that is the length, as on a mesh. Without a unit it stays the cost on entry |
| `from` | Any point, and `path[0]` is that point. A unit up to 0.5 enters the route at the center of its own cell. A larger one takes the nearest center, at most `ceil(radius - 0.5)` cells away, that it has room on and can go to |
| A start too near a wall | Physics pushes units into walls. The way to that first center may keep only the room that the unit has, and never less |
| `to` | A cell that the whole unit fits on, or the answer is `Goal`. Round a click to its cell |
| Budget | It counts expanded cells and never changes the route. The lines are drawn in the tick that finds the goal |
| Wrong input | A radius that is negative or not finite is a `RangeError`. A unit on a mesh does not compile, and is a `RangeError` without types |

The last rule for lines looks like too much, but it is needed. Without it, a unit that asks again on its way can go back and forth between two routes for ever. That was 18 of 30,883 walks on maps where each cell has a cost of its own, and 0 of 66,262 with it.

## Who owns what

| State | Owner | Saved |
| --- | --- | --- |
| The size of a unit | The game, which passes it. `start` copies it into the search | In a pending search: `"unit":{"radius":0.4}` |
| Which cells have room | Nobody. It is computed from the map and the radius | No |
| The path | The result | As today, with fewer points |

One map serves units of all sizes, and an edit is made once. A restore repeats the expansions with the saved radius. Old saves load.

## Grid and mesh

| | Grid | Mesh |
| --- | --- | --- |
| Straight lines | New, for a unit | Today, by the funnel |
| Radius | New, for each search | In the polygons. One mesh for each size |

The cells of a grid come from the level, and nobody can shrink them by 0.4. The author of a mesh can draw it smaller. The common trick for a mesh is to shorten each shared edge by the radius, and that is wrong. At an edge of 45 degrees it leaves only 0.71 of the radius. Godot does not do it at the search either: `agent_radius` is baked, and each size needs a map.

## How it works

`body.ts` is new, with 154 lines. `search.ts` and `mesh.ts` did not change, and the module grew from 555 to 749 lines.

- `fits` says if a disc has room on a line. It reads only the cells near the line.
- `ground` is the price of a line.
- `enter` finds the center at which a unit joins the grid.
- `straighten` doubles the reach of a line until one fails, and then halves what is left. It does this from both ends of the route and keeps the cheaper result.

All of it uses `+ - * /`, `Math.sqrt` and functions that only pick or round. Comparisons have a slack of one part in a billion. A unit that touches a wall is then not stopped by the last bit, and a point does not slip through a corner by it.

## One fix comes first

The new field hides `boat.route` from the page of the harbor game in `test/fixtures/navigation`, and the game stops compiling. The fault is older. `HasNodes` in `Node.ts` hid the answer of every offered Effect whose type has an optional key. That line is fixed, with a type test, in a commit of its own before the rest.

## What breaks

Nothing for a game that passes no unit. The changeset is a minor. A game that starts to pass one should know:

- The path has no point for each cell. To count steps or paint tiles, leave the unit out.
- Read the ground under the unit for its speed, and not under `path[next]`, which may now be far away. The harbor game does the latter.

## Limits

- **Large units need odd passages.** A unit goes through the centers of cells. A radius of 1 needs a passage of three cells, although two would do. Use smaller cells.
- **No path of cells for a large unit.** One that moves tile by tile and covers four of them cannot ask for its steps. It could be a second option later.
- **Not always the shortest.** The search picks the route by steps, and the lines only improve that route. The table below has the numbers.
- **Ground that changes from cell to cell stays stepped**, because of the last rule for lines.
- **A large unit costs more to search**, about 2 times as much at a radius of 1 and 4 times at 5.
- **A large unit may be refused where it stands**, also on a path that it was just given. It gets `Start` if no center near it has room, or `Disconnected` if the nearest one is on the wrong side of a wall.
- **An edit does not touch a path that was found.** That is [#1014](https://github.com/lucasthevenet/arcadekit/issues/1014).

## Not taken

| Idea | Why not |
| --- | --- |
| A second option, `straight: true` | It allows straight lines without a thought for the radius. A default radius would hide the one number that matters |
| Straight lines for everyone | A board game needs its cells |
| `Nav.straighten(map, path, radius)` | The search must know the radius too, or it finds a route that the unit cannot walk. The game would say it twice |
| The radius in `Nav.grid`, as Godot bakes it | One map for each size, each edit made many times, and each map in the save |
| `from` as a cell | A unit that asks again walks back to the middle of its cell. 1195 of 1605 such walks never arrived |
| `to` as any point | A goal beside a wall has no room for the unit. A large one that asked again had not reached 208 of 220 such goals after three times the expected time |
| Only lines over ground of one cost | A corner at every border of a field |
| The best of all lines over the route | At most 0.6 points shorter, but the last tick took up to 3.4 ms, against 0.9 |
| Lines inside the search (Theta*) | Each expansion tests a line, so a budget buys less. By the table below, 0.4 to 1.8 % is left to gain on average |

## How it was chosen

Three designs were made apart from each other, each with a prototype. A judge compared them, and a check of our own ran on all three.

| Design | What it did | Verdict |
| --- | --- | --- |
| A | Two options, `radius` and `straight`. Both ends are cells | Not taken. Units that ask again get stuck. From it come the reasons for a wall around the map |
| B | One option. `cost` is the price of the path, `from` is any point | **The base.** Its rules are the honest ones. But rounding stopped units at walls, a large unit could clip one on its first line, and the last tick grew with the square of the path |
| C | One option. Both ends are any point, and `cost` is that of the steps | From it come the doubling and halving, the slack, the start too near a wall and the last rule for lines. Its lines could cost up to 22 % more than the cells |

B and C came to the same option without knowing of each other. The judge recommended this same mix, and warned that it can go back and forth. The two repairs for that came after the judge: the last rule for lines, and the slack at corners.

The judge and the designs are all models of one vendor, so they may share blind spots.

## What was checked

`check.ts` has its own geometry and uses only the public API. These runs are of the code that was built.

- 12,187 requests on random maps with radii from 0 to 1.5. No line clips a wall or costs more than the cells. `Unreachable` agrees with a flood fill. Random budgets and restores give the same path.
- 2442 walks with 53,076 new searches on the way. All arrived.
- 132,556 starts at any point of an open cell, 51,722 of them too near a wall. No path came nearer to a wall than the radius, or than the unit already was, and each `cost` was right.
- 111,146 walks that ask again until they arrive. Two units with a radius of 0.7 were refused in a passage two cells wide, as the limits say. None went back and forth.
- `pnpm run sabotage:kernel` breaks 14 rules of this module, one at a time. A unit test catches each.

A review of the finished code found two faults that `check.ts` had missed. A line one bit off a column had no price for a swamp on its way, and a line that was almost level saw no wall. Both are fixed, and `check.ts` now also starts within the last bits of a line of centers.

Length times ground against the best lines on the whole map, 24 x 24 cells. 1 is perfect.

| Map | Cell to cell | With a unit | Worst |
| --- | --- | --- | --- |
| Scattered walls | 1.041 | 1.009 | 1.022 |
| Few walls | 1.041 | 1.007 | 1.021 |
| Rooms | 1.046 | 1.004 | 1.026 |
| Rooms, radius 1 | 1.049 | 1.004 | 1.010 |
| Mixed terrain | 1.024 | 1.018 | 1.051 |
| Fields | 1.039 | 1.004 | 1.017 |

Milliseconds for the whole search, and for its last tick alone. Each is the median of five runs in Node on one shared machine.

| Map | No unit | Radius 0.4 | Radius 1 |
| --- | --- | --- | --- |
| `bench/navigation.ts`, 96 x 64 | 14.7 / 0.3 | 15.8 / 0.9 | No route |
| Open, 512 x 512 | 1.4 / 0.2 | 3.0 / 0.5 | 3.2 / 0.5 |
| Road in grass, 256 x 256 | 147.4 / 0.2 | 143.9 / 0.6 | 259.2 / 0.7 |
| Cost 1 to 3 at random, 256 x 256 | 143.1 / 0.2 | 136.0 / 0.6 | 223.9 / 0.8 |

Not checked: a proof that a unit that asks again always arrives.

To run it again:

```bash
pnpm run build:core
node --experimental-strip-types design/navigation/check.ts paths   # or walks, any, again
```
