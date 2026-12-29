# Units that steer around each other: declare a unit, ask it for a velocity, move the node

Status: **built.** This is U8 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). [The guide](../../apps/docs/src/content/docs/guides/navigation.mdx) teaches it. `check.ts` tries to break it.

## In short

1. `Avoidance.unit({ radius })` in `make` declares a unit. The other units see it from then on.
2. `unit.steer(wanted)` gives the velocity that it should have in this tick. The game moves the node, as before.
3. `unit.follow(path, { speed, map })` does the same along a path of `Nav`. It stays out of the walls, and says when the unit has arrived or has to search again.
4. A unit that never asks gives way to nobody, and the others go around it. That is a player, a cart or a guard who stands.
5. A unit that has arrived and still asks makes way, and then comes back.

No game has to report how fast a unit moves. The kernel measures that after each tick, whatever moved the node.

## What a game writes

```ts
const map = Nav.grid(rows)
const size = { radius: 0.4 }

class Guard extends Node.Service<Guard>()("Guard", {
  make: Effect.fnUntraced(function*({ start, goal }: { readonly start: Vec2.Vec2; readonly goal: Vec2.Vec2 }) {
    const place = yield* Node2D.place(start), unit = yield* Avoidance.unit(size)
    const search = (from: Vec2.Vec2) => Nav.findPath(map, from, goal, size)
    const route = yield* Node.state(search(start))

    yield* Node.process(Effect.gen(function*() {
      const found = yield* route.get, at = yield* place.get, delta = yield* Node.delta
      if (found._tag !== "Found") return
      const step = yield* unit.follow(found.path, { speed: 3, map })
      if (step.lost) yield* route.set(search(at))
      yield* place.set({ ...at, x: at.x + step.velocity.x * delta, y: at.y + step.velocity.y * delta })
    }))
    return { place: place.get }
  })
}) {}
```

Two of these that swap places through a door of one cell both arrive.

| A game wants | It writes |
| --- | --- |
| To chase or slow down without a path | `unit.steer(Steering.seek(at, target, 3))`, or `arrive` with `{ speed: 3 }` |
| A player who gives way to nobody | `Avoidance.unit({ radius: 0.4 })`, and nothing else |
| A character that slides along physics | `body.slide(step.velocity)` instead of `place.set` |
| A dynamic body | `body.velocity.set({ ...step.velocity, angular: 0 })` |
| Teams that walk through each other | `Avoidance.unit({ radius: 0.4, groups: Groups.make(1, 1) })` and `Groups.make(2, 2)` |
| A guard who holds a door | Stop calling `follow` once `step.arrived` is true |
| A crowd that lets others through | Go on calling `follow` |
| Units on the ground in 3D | The same, with `Node3D.place`. `x` of a velocity is x, and `y` is z |

## Every name that is new

```ts
// arcadekit/navigation, module Avoidance
interface Options { readonly radius: number; readonly groups?: number }
const unit: (options: Options) => Effect.Effect<Unit, never, Making>

interface Unit {
  readonly steer: (wanted: Vec2, limits?: Limits) => Effect.Effect<Vec2>
  readonly follow: (path: readonly Vec2[], limits: Limits & { readonly speed: number }) => Effect.Effect<Step>
}
interface Limits { readonly speed?: number; readonly map?: Nav.Grid }
interface Step { readonly velocity: Vec2; readonly arrived: boolean; readonly lost: boolean }
```

No existing name changes. `follow` is a method and not an extension of `Steering.follow`, because it needs to know the others.

## The rules

| Rule | Exact meaning |
| --- | --- |
| What a unit knows | The last commit: where each unit was after the last tick, and how far that tick had moved it. So it does not matter who asks first |
| Velocity of others | The way of a node in the last tick, measured after the processes and the physics. A carried unit moves with what carries it |
| A jump | A unit that moved farther than its own width, and farther than its answer said, was moved elsewhere. It counts as standing |
| Who steers | A unit that got a velocity from `steer` or `follow` in the last tick. All others will not move aside |
| Sharing | Two that steer do half of it each. A unit does all of it for one that does not steer. It starts sooner then, and steps back as fast as that one comes |
| Joining | A unit gets no velocity in the tick in which it joins, because the others cannot see it yet |
| Carried units | A unit does not mind what carries it, or what it carries. A body is carried by nobody, wherever its node is |
| `groups` | Two units mind each other if each accepts the other, as for bodies. All mind all by default |
| `speed` | The most that the answer can be. For `steer` it is the length of `wanted` by default. At 0 the unit does not steer, so give a speed to one that wants to stand and make way |
| `map` | One cell is one unit of length, as for `Nav`. All that is outside the map is a wall |
| No overlap | Units that all steer and do not overlap will not overlap, and none enters a wall of its map. This holds if the game moves each of them by the answer |
| Overlap at the start | They come apart, half each. Two on one spot get a direction from their ids |
| Head on | Both turn to the same side, so they pass. It is their right where y goes up, and their left on a canvas |
| Who goes first in a jam | Who has not arrived yet, then who joined first. A stuck unit makes those right in front of it step aside, and they pass that on |
| Where on the path | At the nearest part that the unit sees in a straight line. Nothing has to be saved for it. Without a map it goes from corner to corner |
| `lost` | It sees no part of the path. The velocity is 0. Search again from its place |
| `arrived` | It has been at the end. It is also true if others who came for the same end stand in front of it. It stays true while the unit makes way. It is false again after a jump, and while the unit is `lost` |
| Time | A velocity is per second of the unit's own `Node.delta`. While its time stands still, it is in the way |
| 3D | Units are circles on x and z. Two whose heights differ by more than both radii do not mind each other |
| Wrong input | An empty path, a radius that is not above 0, or a speed that is negative or not finite is a `RangeError`. A unit without a place, declared twice, on a page, or asked in `make` is a `TypeError` |

## Who owns what

| State | Owner | Saved |
| --- | --- | --- |
| Where the unit is | The game, in its place or body | As before |
| The path | The game | As before |
| Measured velocity, the last tick that it steered, its turn, the goal that it reached | One cell of the node | Yes, about 110 bytes for a unit that moves |
| Radius and groups | The node, from `make` | No, `make` says it again |
| The search tree of all units | A cache for each commit | No |

A turn is what a unit tried to do, and for whom. Without it, units that block each other would not know who goes first.

## How it works

`avoid.ts` is the arithmetic, 338 lines. `Avoidance.ts` is the nodes, 311 lines. Each unit does this in each tick:

1. **Look around.** It takes the 12 nearest units that it could meet within 2 seconds, and all that it could touch in this tick. The search is the `bvh` that `Spatial2D` uses.
2. **Make way.** If a unit that goes first is stuck right behind it, it wants to go aside instead.
3. **Pick a direction.** It tries 22 directions at full and half speed, and standing. A direction costs more the farther it is from the wanted one, the more it differs from the last tick, and the sooner it meets a unit or a wall.
4. **Take back what must not be.** Between two units there is a line, and each stays on its side of it in this tick. Both work out the same line from the commit. Walls add lines too. The answer is the velocity nearest to the picked one that keeps to all lines.

Step 3 is a judgement and can be wrong. The rule "No overlap" stands on step 4 alone.

All of this uses `+ - * /`, `Math.sqrt`, functions that pick or round, and `Scalar` for the fixed directions. That is the rule of the kernel for the same bits in every engine.

Three existing files change inside. `body.ts` exports two helpers and gains `rejoin`, which finds the way back to a path. `near.ts` gives its function `stood` to `place.ts`, so that both can use it. The measuring uses `tree.late`, which only pages used so far.

## What Godot does

| | Godot | Here |
| --- | --- | --- |
| Asking | Set `velocity` on a `NavigationAgent`, and hear `velocity_computed` later | One call that answers in the same process |
| Velocity of others | What the game set as `velocity` | Measured |
| Walls | Avoidance knows neither the navigation mesh nor physics | It knows the grid. Physics works with `slide` |
| Who avoids whom | `avoidance_layers`, `avoidance_mask`, `avoidance_priority` | `groups` |
| Tuning | `neighbor_distance`, `max_neighbors`, two time horizons | None |

## What breaks

Nothing. A game that declares no unit runs as before. A game that adds units changes its checkpoints, as with any new state.

## Limits

- **A guard who stops asking can close a passage.** The path search does not know who stands where, so a walker waits behind that guard for ever. Paths around standing units belong to [#1014](https://github.com/lucasthevenet/arcadekit/issues/1014).
- **Tight formations do not always fill.** Two blocks of 20 with places 1 apart swapped sides, and 32 of 40 got in. 25 units that changed places in such a block filled 17. With places 2 apart, all 40 got in.
- **A door from both sides can keep one unit out.** With tight places behind the door, 7 of 8 got in at a speed of 5, and also at 20 ticks per second. All 8 did at a speed of 2 and 60 ticks.
- **A crowd turns a lot at 20 ticks per second.** 30 units in a corridor of 3 cells made 139 turns of more than 90 degrees within a tick, and 2 at 60.
- **A fast player runs into units that stand.** They step aside, but not in time. At a speed of 3 the player overlapped 16 of them by up to 2% of both radii, or 8% at 20 ticks per second. With 25 packed ones it was up to 75%.
- **On something that moves, a unit drifts.** One that walks across the deck of a sailing ship next to another unit was carried along the deck instead. Its measured velocity has that of the ship in it. Alone, or with the ship at rest, it goes right. A fix has to save the velocity of the carrier.
- **Many units on one spot are slow.** 100 that start on top of each other take 21 ms of a tick until they are apart, and 500 take 340 ms. Spread them out.
- **A path that crosses itself is ambiguous.** A unit can go on along the wrong part. `Nav` never gives such a path. A patrol should follow one leg at a time.
- **Grids only.** On a mesh `follow` goes from corner to corner without a map, so others can push a unit over the edge. Use `body.slide` there.
- **Nodes only.** Entities of a `World` cannot be units yet. `avoid.ts` knows nothing of nodes, so that can come later.
- **Bodies push each other too.** Give a body a little less radius than its unit.
- **Ask in the unit's own process.** `Node.delta` answers for the node that runs. A parent that moves a child with another time scale moves it too far.
- **About 500 units.** They take 9 ms of a tick, and 1000 take 22 to 36 ms. A tick at 60 has 16.7 ms.

## Not taken

| Idea | Why not |
| --- | --- |
| Set a wanted velocity and let the engine move the node | Two masters for one place. It does not work with `slide`, and a cutscene has to switch it off |
| A call that also searches the path | It hides the budget of `Nav.advance`, and saves a path that the game cannot see |
| `Crowd2D` and `Crowd3D` | The place of a node already says which one it is |
| `priority`, as in Godot | A large unit with priority left its line by 0.70, and by 0.48 without. It can come back once it helps |
| A list of units for a `World`, in the first version | It made three more types public, and no game asks for it yet |
| `next`, as in `Steering.follow` | One more state for the game to save and reset. The path and the place say enough |
| The game reports velocities | It forgets, or reports what it wanted and not what happened |
| Half planes alone, as in ORCA | One designer tried it and reported that two units head on, rings and a unit that stands all braked to a halt |
| Units that arrived stand firm | They closed doors behind them. 8 of 12 units got through one, and 12 of 12 do now |

## How it was chosen

Three designs were made apart from each other, each with a prototype. A judge compared them, and a check of our own ran on all three.

| Design | What it did | Verdict |
| --- | --- | --- |
| A | `unit.steer(wanted)`, and a pure `Steering.toward` that finds the way back to a path. Of two units one always goes first | Not taken. 1 of 8 got through a door from both sides, and 2 of 12 through one with room behind it. At 20 ticks per second no unit got through a roomy corridor |
| B | `Crowd2D.join`, then one call `walk(to, speed, map)` for a point or a path | Not taken as the base. All got through every scene with room. But only the 16 nearest units were sure not to overlap, and 120 units at random made 163 sharp turns. From it come the path without `next`, and the rule for jumps |
| C | `unit.steer` and `unit.follow`, with lines that nobody crosses, `priority`, and the same for a plain list | **The base.** No overlap in any scene where all steer, and 4 sharp turns in the same 120. Units that had arrived blocked the others |

The judge chose the same base. It found that `priority` did the opposite of its name, and asked for fewer names, so `priority` and the list went. Two rules are newer than its verdict, and only our own check has seen them: units that arrived make way, and carried units do not mind each other.

The judge and the designs are all models of one vendor, so they may share blind spots.

## What was checked

`check.ts` plays 45 scenes through the public API and has geometry of its own. The unit tests cover the rules. The radius is 0.4 and the speed is 2 if not said otherwise. "Slowest" is the time until the last unit first came to its goal, in parts of its straight way through all walls and units.

| Scene, at 60 ticks per second | At the goal | Slowest | Sharp turns |
| --- | --- | --- | --- |
| Head on | 2/2 | 0.98 | 0 |
| Ring of 60 that swaps sides | 60/60 | 2.03 | 1 |
| Two streams of 30 against each other | 60/60 | 1.77 | 10 |
| One of radius 2 through 60 small ones | 61/61 | 1.15 | 0 |
| Player at speed 3 through 30 walkers | 31/31 | 1.09 | 1 |
| 200 at random in 40 by 40 | 200/200 | 1.93 | 19 |
| Door of one cell, 20 units | 20/20 | 3.33 | 3 |
| The same door from both sides, 12 | 12/12 | 5.57 | 0 |
| Corridor of 3 cells, 30 both ways | 30/30 | 3.04 | 2 |
| Corridor of 1 cell, 4 both ways | 4/4 | 2.15 | 0 |
| 80 units in rooms with doors | 80/80 | 1.71 | 1 |
| 30 of all sizes and speeds on a random map | 30/30 | 3.57 | 2 |
| Corridor of 3 cells with tight places, 12 both ways | 10/12 | 3.85 | 8 |
| Two blocks of 20 with tight places | 32/40 | 2.90 | 34 |

- **Overlap and walls.** 0 in all 45 scenes, but for the two in which a player walks through a standing crowd. Units that start on top of each other have 2 seconds to come apart. The same held for all 45 scenes at 20 and at 30 ticks per second, 2.5 times as fast, and 20 times as large, and for the random ones with 4 more seeds.
- **The check can fail.** Without avoidance it finds overlaps in 40 of the 45 scenes, and a wall depth of 0.4, which is a whole radius.
- **A player who really crosses.** The first version of the scene let the player pass in front of the walkers. With a real crossing, 41 of 60 runs overlapped, by up to 0.9 of both radii. So units now start sooner for who does not steer, and it is 0 of 60.
- **Restore.** A session loaded from a third of the way gave the same last 10 frames, in all of those runs. 3000 rollbacks after wrong predictions, with units that join, end and jump, each gave the bytes of a machine that loaded the save.
- **Units that steer now and then.** In 39800 ticks of units that at times move by themselves, no two that steered came to overlap.
- **Walls at high speed.** Units at up to 60 per second, at 10, 20 and 60 ticks per second, entered no wall and passed through none.
- **Every engine.** A crowd of 24 with a player gives the same checkpoints for 1500 ticks in Node and in Chromium. The compatibility job asks the same of Firefox and WebKit.
- **A look at it.** Drawn from above, a ring, a door, a corridor and a crossing look sensible. Lanes form, and units take turns at the door.

A second reader found three ways in which a rollback could differ, and more. All are fixed but two, and those are the limits about a ship and about many units on one spot.

Making way has a price. In one run of 120 units, all had been at their goals after 1.6 times the straight way. One was then sent aside late, and came back at 7.9 times.

Milliseconds of processor time for one tick of a whole session, with one unit for each 8 square units. Each is the median of 5 runs in Node, with the lowest and highest. The machine has 4 cores and was shared.

| Units | With avoidance | The same game without |
| --- | --- | --- |
| 100 | 1.6 (1.6 to 2.3) | 0.3 |
| 300 | 5.0 (5.0 to 5.3) | 0.8 |
| 500 | 8.9 (8.5 to 9.4) | 1.2 |
| 1000 | 27.5 (21.7 to 36.3) | 3.0 |

Not checked: a proof that every jam ends, and a game with players.

To run it again:

```bash
pnpm run build:physics
node --experimental-strip-types design/avoidance/check.ts   # about a minute. Part of a name runs only those scenes
RATE=20 node --experimental-strip-types design/avoidance/check.ts   # also FAST, SCALE, SEED, and NONE=1 for no avoidance
node --experimental-strip-types design/avoidance/bench.ts
```
