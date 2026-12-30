# Out of view: what nobody sees is left out by itself, and far nodes of a game have fewer turns

Status: **built.** This is C19 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). The [guide](../../apps/docs/src/content/docs/guides/out-of-view.md) says how to use it, and this says why it is so. "Today" below is fe83f91, before it was built. "The prototype" is the patch on top of that, with which the numbers were taken.

## In short

There are three parts, as in Godot.

| | What it leaves out | What you write | Godot |
| --- | --- | --- | --- |
| **By itself** | Shapes with a certain size, animations that no picture asks for, and particles | Nothing | Culling of canvas items |
| **`Draw2D.reach(12)`** | Text, what you paint by hand, and everything else below the node | How far it draws | `visibility_rect` |
| **`Spatial2D.awakeNear(Hero, 400)`** | Turns of the whole node in the game: its processes, timers and tweens | How near somebody has to be, and how often it has a turn further away | `VisibleOnScreenEnabler2D` |

1. The first two change only the picture. What comes back is where it would be if it had never rested, and so is the smoke that a chimney or a cart left along its way.
2. The third changes the game, so the game decides it, and not a camera. It is the same on every machine.

Measured with 1,000 units of which 100 are in view, and with 1,000 enemies that are all far away:

| | Today | Then |
| --- | --- | --- |
| Sprites and bars, with nothing written, tick and frame | 8.4 and 9.5 ms | 3.9 and 4.2 ms |
| The same with steady smoke, with nothing written | 17.6 and 15.6 ms | 9.7 and 7.2 ms |
| Enemies with `awakeNear`, a turn in each 4th tick | 2.9 to 4.7 ms a tick | 1.7 to 2.1 ms |
| The same enemies, further than the last tier | 2.9 to 4.7 ms a tick | 0.5 ms |

**What it costs.** With all 1,000 in view a frame takes 11.0 ms and not 9.2, and with smoke 18.6 and not 15.7. When a camera cuts to a crowd that was resting, that one frame takes two to three times as long as today. See [the numbers](#what-it-costs).

## The cause

A page asks every node for its shapes before each frame, and steps every animation and emitter in each tick. The core cannot leave one out, because it does not know how large it is. To find out it would have to ask for the shapes, and that is most of the cost.

The issue asks for "is it on screen". A game can answer that today with `camera.visible`, stop time with `Node.timeScale` and hide the node with `Draw2D.item({ visible })`. For the same 1,000 units that saved nothing, in one run of each:

| | Tick | Frame |
| --- | --- | --- |
| Nothing done about it | 20.1 ms | 16.9 ms |
| Time stops out of view | 19.0 ms | 16.3 ms |
| Time stops, and the node is hidden | 18.9 ms | 18.7 ms |

Asking one reading takes about 5 µs for each node in a tick and 10 µs in a frame, and the core still enters a node whose time stands still. So a bare reading would answer the question and miss the point of it. What was stopped also comes back in the past, and an emitter that is stopped never ends its `drain`.

## What happens by itself

A shape is left out when no camera shows it and its size is **certain**: the props that say where it is and how large are plain numbers. Its colour, picture, pose and opacity may be bound.

```ts
// Left out by itself. The pose changes, and the size does not.
yield* Draw2D.AnimatedSprite.add("Body", { image, pose, x: -8, y: -8, width: 16, height: 16 })
// Always asked for, because its width may change at any moment.
yield* Draw2D.Rect.add("Health", { x: -8, y: -12, width: health, height: 2, fill: "lime" })
```

| Certain | Not certain, so asked for as today |
| --- | --- |
| `Circle`, `Rect`, `Image`, `Sprite`, `AnimatedSprite` | `Text`, everything in a `paint` |
| `Particles`. Their speed and lifetime say how far they get | A picture with a shader that is bound, or that draws beyond it |
| `Box`, `Sphere`, `Plane` in three | `Mesh`, `Instances`, `Model`, and whatever has `castShadow` |

It follows the scales around it, and is tested with the camera of its own picture. A renderer says it with `shape(draw, { size: { from, radius } })`.

**An animation rests when the last picture did not ask for it.** It catches up as soon as anybody does, so this needs no size. One goes on when somebody listens to its markers, or when its `speed` is an Effect. Nobody can say later how fast that went. With a reach that one rests too, and comes back in another step of its walk.

**Particles rest as well, also steady smoke.** While nobody sees an emitter, it only notes what is born: when, where, and with which random numbers. When it comes back, they are born with those numbers and moved to now in one step. So they are the same particles as if it had never rested, along whatever way the node took. A bound `rate` works too, because it is still asked for in each tick.

Think of a cart with a smoking chimney. It drives around a corner out of view. When the camera finds it again, the smoke lies around the corner, and not in a heap at the cart.

Godot keeps what a node drew last and has its size from that. Here a node is asked anew in each frame, and that is the cost to avoid, so the size has to be known before.

## A node of a game that has fewer turns far away

```ts
class Slime extends Node.Service<Slime>()("Slime", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 900, y: 0 })
    // Up to 200 it has a turn in each tick, up to 400 in each 4th, and further away none.
    yield* Spatial2D.awakeNear(Hero, [{ within: 200 }, { within: 400, every: 4 }])
    yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x - 20 * dt }))))
  })
}) {}
```

`awakeNear(Hero, 400)` is short for one tier with a turn in each tick. How often is one question, and never is the last answer to it. `Spatial3D` has the same.

| | Between two turns | Further than the last tier |
| --- | --- | --- |
| Time | Is made up. `Node.delta` is that of all the ticks since the last turn | Stands still, as with `Node.timeScale(0)`, and is not made up |
| Processes, timers, game animations, abilities, behavior trees | Go on at the turn | Stand still |
| What a tween, a timeline, a cooldown or `timer.left` says | Goes on in each tick | Stands still |
| What begins there, as a stun when it is hit | Counts from that moment. It is never over too early, and is over with the first turn after its time | Waits |
| Bodies | Move in each tick, at their own speed | Stand still, and are in the way |
| Units that [steer around each other](../avoidance/DESIGN.md) | Go as fast as from turn to turn for the others, which make way as before | Are in the way |
| Signals, presses, messages | Are heard at once, so it can be hit. `Node.delta` is 0 there | The same |
| What a page draws of its place | Glides to where the last turn took it, at an even speed. What it carries stays on it | Stands still |

- **They take turns.** The number of a node says which tick is its own, scattered so that a crowd of any make is spread. No tick has all of them.
- **The nearest member counts**, so with several players it is as awake as the nearest one makes it.
- **It changes tier right after a turn.** So nothing is lost or counted twice, and it may wake up to `every` ticks late.
- **It goes with `Node.timeScale`.** A pause holds in the middle of a turn, and the slowest `every` of a node and those above it counts.
- **One call for a node.** A second one is a `TypeError`. A tier that is nearer than the one before it, or has more turns, is a `RangeError`.

**Why not the camera, as in Godot.** Each player has another camera, and a server has none. If a camera woke the enemies, two machines would disagree about where they are. A replay would come out different for whoever looks elsewhere. The issue rules it out as well: it must not change the simulation. A distance between nodes of the game is the same everywhere and goes back in a rollback.

So the distance has to be larger than what a player can see. Otherwise enemies stand still in the picture. Nothing warns of that.

**This works today, but it saves nothing.** `Node.timeScale` with `Spatial2D.nearest` freezes in the same way. The core enters each node that stands still to find that out, and asks each its question as an Effect. With light enemies, 100 of 1,000 near, that took 4.7 ms a tick, and 3.1 with nothing said. That was measured on the first prototype.

| 1,000 enemies, ms a tick, medians of 3 runs | Light ones | With five times the work |
| --- | --- | --- |
| Nothing said, today | 2.9 (2.8 to 3.0) | 4.7 (4.6 to 4.7) |
| Nothing said, prototype, 6 runs | 2.9 (2.9 to 3.4) | 4.8 (4.6 to 4.9) |
| All in a tier with a turn in each tick | 3.9 (3.8 to 3.9) | 5.8 (5.6 to 6.1) |
| All in a tier with a turn in each 4th tick | 1.7 (1.7 to 1.8) | 2.1 (2.1 to 2.3) |
| The same, while something spawns and goes in each tick | 2.0 (2.0 to 2.0) | 2.5 (2.5 to 2.6) |
| All in a tier with a turn in each 8th tick | 1.0 (1.0 to 1.1) | 1.2 (1.2 to 1.4) |
| Nobody near | 0.5 (0.5 to 0.5) | 0.5 (0.5 to 0.5) |

A turn in each 4th tick saves 41 to 56% and not 75%. What is left is mostly real work: a fourth of the turns, their question of who is near, and the commit. **That question costs about 1 ms for 1,000 enemies in a tick**, so `awakeNear` only pays off for a game in which many are far away.

For rooms and areas that should be gone and not only still, `Land.stream` already adds and frees sections.

## The shape

```ts
// Draw2D, and the same in Draw3D
/**
 * Say how far what this node and all below it draw reaches from it, at most. While no camera shows any of that, its shapes
 * are not asked for, and its animations and particles rest. When it comes back they are where they would be now.
 *
 * It is a radius in units of the node, so the `scale` of an `item` makes it larger too. Say too much rather than too
 * little: what reaches further goes and comes in one piece at the edge. Particles need no room in it.
 *
 * It gives whether some of it was in the last picture, on any surface, and says yes before the first one.
 */
export const reach: (radius: number) => Effect.Effect<Node.Reading<boolean>, never, Node.Making | Node.OnPage | Renderer2D>

// Spatial2D, and the same in Spatial3D
export interface Tier {
  /** Up to how far, as `nearest` measures it. */
  readonly within: number
  /** It has a turn in each of this many ticks there, and makes up the others. Defaults to 1. */
  readonly every?: number
}
/**
 * Say how often this node and all below it have a turn, by how near a member of a class is. Further away than all of it
 * their time stands still. It gives whether somebody is near enough.
 */
export const awakeNear: <Self, Shape>(type: Context.Service<Self, Shape>, near: number | readonly Tier[]) =>
  Effect.Effect<Node.Reading<boolean>, never, Node.Making>

// Renderer.nodes, for who writes a renderer
/** How far it reaches, and the props that say so. When none of those is bound its size is certain. */
shape(draw, { size: { from: ["x", "y", "radius"], radius: ({ x, y, radius }) => Math.hypot(x, y) + radius } })
/** It changes the picture from anywhere, as a light does, so it is drawn wherever its node is. */
shape(draw, { everywhere: true })

// Renderer.Optics, for who writes a camera
/** Whether some of what lies around a point may be in that view. */
readonly sees: (view: View) => (at: { x, y, z? }, radius: number) => boolean
```

It is a radius because that does not change when a node turns, and because it is the same one number in both spaces. It is a plain number and not a reading, because a reading costs what the reach saves. One that is negative or not finite is a `RangeError`.

| State | Owner | Written |
| --- | --- | --- |
| How far a node reaches | The view of that node | Once, when it is made |
| The tick of the last picture that showed it | The node | By the page, as it draws |
| The tick of the last picture | The page | As it draws |
| Up to when an animation or an emitter has played, and what was born since then | That one | When it steps, rests or catches up |
| How fast a node goes, how often it has a turn, and what it is owed | The clock of that node, in the game | When one of them changes, and not at a turn |
| What the clock around a node said when it joined between two turns | The node, in the game | Once, when it joins |
| When a clock has its next turn | The clock. It follows from the row above, so it is in no commit and counts for nothing after a rollback | When it is asked how fast it goes |
| The way from one turn to the next in the picture | The page, once for each match and each place | As it is drawn |

A node is in view when its tick is not before that of the page. **This mark never decides what is drawn.** Each frame tests that anew, with its own camera. The mark only says whether an animation works now or later, so a wrong mark costs time and shows nothing wrong.

## What a page writes

A sheep that rests while nobody sees it. Its sprite and its dust need nothing. Only the first line is new, and it is there for the name, because nobody knows how wide a text is:

```ts
class SheepView extends Node.Service<SheepView>()("SheepView", {
  make: Effect.fn(function*(_: Node.Observed<typeof Sheep>) {
    yield* Draw2D.reach(40)
    const { pose } = yield* Animation.add("Walk", Walk)
    yield* Draw2D.AnimatedSprite.add("Body", { image, pose, x: -8, y: -8, width: 16, height: 16 })
    yield* Draw2D.Particles.add("Dust", { capacity: 40, rate: 0.5, lifetime: [20, 40], speed: [0.2, 1], size: [1, 2] })
    yield* Draw2D.Text.add("Name", { x: 0, y: -12, value: "Dolly", font: "8px sans-serif", fill: "white" })
  })
}) {}
```

Work of your own that only moves what is seen:

```ts
const inView = yield* Draw2D.reach(40)
yield* Node.process(Effect.flatMap(inView, on => on ? moveGrass : Effect.void))
```

A part with a reach of its own is `Node.box("Flag", Draw2D.reach(20), flag)`. The reach goes into the first effect, as an `item` does. In the second one it is about the node around the box, and nothing warns of that.

## How it behaves

**The core rests only what it can catch up with.** It cannot know what a process of the author does. In one of the other designs a page process that pressed a button for the player rested too. It fired 14 shots with its gun in view and none out of view.

| | Out of view |
| --- | --- |
| Shapes and all their props | Not asked for, where the size is certain or a reach says it |
| `Animation.add` | Rests, unless somebody listens to its markers or to `ended` |
| Particles | Rest once none can be in the picture, and note what is born. A burst or a `drain` wakes them |
| `Node.process`, `Node.frame`, tweens, timelines, timers, signals, sounds | Go on |
| Cameras, a `layer` or a `viewport` below | Go on. Those pictures have their own view |
| Lights and fog in three | Go on, because they reach the picture from anywhere |
| Layout, focus and pointers of controls | Go on |

**What comes back**

1. **Animations** are at the frame where they would be. A strike that began and ended meanwhile is over. `pose`, `clip` and `play` catch up first, so nobody meets an old one.
2. **Particles** are the same ones as if each tick had been played. They may lie in another order over each other. An emitter that is so full that it drops some may keep other ones.
3. **Smoke** stays in the picture until it has left as well, also when its chimney is gone. A chimney just outside still smokes into the picture.

| Case | What happens |
| --- | --- |
| Nobody says a reach | What is certain is left out, and the rest is as today |
| Several around each other | Each cuts what is below it |
| The first frame, a teleport, a cut | Right in that frame |
| Between two ticks | Tested where it is drawn, not where it is at the tick |
| Below a scale | The reach goes by the longest axis |
| In a `layer` or `viewport` | Tested against the camera and the part of that picture |
| No camera in the plane | Tested against the surface |
| No camera in space, or a surface without a size | All counts as seen |
| Two surfaces | In view for one is in view |
| In a list that scrolls | Goes by where it has scrolled to. What only the list cuts off is still asked for |
| `item({ visible: false })` | Rests too |
| `Node.timeScale(0)` | Stands still in view or not |
| A page that is never painted, as in most tests | As today, in each tick |
| A match in a room that is corrected | The view ends where one is that never rested |

**A game cannot ask.** The reading only comes from `reach`, and `reach` needs a page. A node with it is refused where its game is run, by `Story.simulate` and `Session.run`, as for all else that only a page has.

## What changes in each file

| File | Change |
| --- | --- |
| `node/near.ts`, `node/clocks.ts` (new), `Spatial2D.ts`, `Spatial3D.ts` | `awakeNear`, and one function that gives a node its own time |
| `node/time.ts` | A clock goes on between two turns, and knows its next one. `Node.delta` of a node that has just joined has no time from before that |
| `physics/internal/nodes.ts` | A body goes by how fast its node goes, and not by its turns |
| `Node.ts`, `Tween.ts`, `Behavior.ts`, `playback.ts` | What begins between two turns is timed from there |
| `page/poses.ts`, `page/follow.ts`, `page/origin.ts` (new) | A place glides between two turns, once for each match. A correction can give the number of a node to another one, and `origin.ts` tells them apart |
| `node/sight.ts` (new) | Whether a node was in the last picture, and the time of something that rests |
| `node/tree.ts` | A drawing `Reach`, the marks, a count of what goes on below a node, and which processes may rest. A tick passes over a node between two turns after one comparison |
| `page/scene.ts` | Tests a node before anything in it is asked. Below one that is out of view it only goes where the count says so. Leaves out a shape whose size is certain |
| `page/cameras.ts`, `camera2d.ts`, `camera3d.ts` | `sees`. A frame asks each camera once |
| `page/particles.ts`, `particles/pool.ts` | Noting what is born, catching up, and where all particles are |
| `animation/Animation.ts` | On a page it rests and catches up. In a game it never rests. A turn of several ticks goes from marker to marker and from clip to clip |
| `Draw2D.ts`, `three/Draw3D.ts` | The API, and `everywhere` for lights and fog |
| `navigation/Avoidance.ts` | The velocity of a unit is measured from turn to turn, apart from that of what carries it, and it looks as far ahead as its next one |
| `node/controls.ts` | How long ago a press was goes by how fast the node goes, also between its turns |

`sight.ts` must not be the first file that loads. `tree.ts` and `time.ts` import each other, and `@arcadekit/gpu` does not load when it is.

## Limits

- **A cut to a crowd is dearer than today.** See the numbers below. The first such cut of a page is the slowest, because its code is cold.
- **A page with all of its nodes in view** pays for the test and gains nothing, also when it never says a reach.
- **A test that looks for a shape off the surface does not find it any more.** Two tests of arcadekit did. `story.paint(view, { size: [0, 0] })` still gives all of them when there is no camera.
- **An enemy that stands still in the picture** is what a too small distance for `awakeNear` looks like. A page that zooms out, or a spectator who looks elsewhere, sees that too.
- **Nothing says that a reach is missing or too small.** One that is too small shows as a jump at the edge. An overlay in the devtools that draws the circles would help, and is not designed here.
- **A long thin thing** has a large circle, so it is asked for more often than it is seen. A box can be added to the call later without a break.
- **A shadow** reaches as far as it falls. A thing whose reach leaves that out loses its shadow at the edge.
- **`Gpu.show` gets nothing.** It has its own cameras. `Draw2D` on a page of `@arcadekit/gpu` goes through the core as elsewhere.
- **A full emitter** may show other particles after a rest than without one. With drag or gravity and a time scale other than 1, a particle is a little off, because its way is worked out in one step.
- **After a jump** into view the smoke lies where the node came from, and builds up anew where it is. That is how it would be if it had never rested. One test of the first prototype wanted a full plume there.
- **A thing that a process moves by hand takes one long step at a turn**, and can pass through a thin wall. At 300 a second and every 4th tick that step is 20. A body does not, and `slide` looks at all of the way.
- **What is drawn far away is late** by up to `every` ticks, because it glides to where it is already. Only the place glides. A number that a view reads changes at the turns.
- **A timer is late** by up to `every - 1` ticks, because it can only end at a turn. A timer of 10 ends after 10 to 13 ticks with a turn in each 4th, and after 10 to 17 with one in each 8th. An `Animation` clip of the game that is played between two turns still counts from the last turn, so it can be early.
- **A jump is drawn as a very fast way** of up to `every` ticks. Nothing tells a teleport from a fast enemy. With an `every` of 30 that is half a second, and a push by a hit takes as long.
- **A place that something `unscaled` moves** in each tick, in a node with fewer turns, is drawn late as well.
- **`every` and `within` change a game**, so a recording made with other tiers does not play back the same.
- **The clock in a checkpoint has more fields**, so an old checkpoint of a game with a `timeScale` does not load. That follows from its schema and was not tried.
- **`inView` is about the last picture**, so in a `Node.frame` it is late by one after a cut.
- **three makes its objects again.** A model that comes back is cloned. In a script without a graphics card that took about 0.2 ms for 30 bones.
- **A camera written outside of arcadekit** has to add `sees`. It stops compiling, on purpose.

## What it costs

All in Node, without a renderer, on a machine that others share. 1,000 units with an animated sprite, a bar and an emitter with a `rate` each. Medians in ms, with the range over the runs. Today and the prototype took turns.

| 100 of 1,000 in view, 5 runs | Tick | Frame |
| --- | --- | --- |
| Sprite and bar, today | 8.4 (7.4 to 9.1) | 9.5 (8.7 to 10.3) |
| Sprite and bar, prototype | 3.9 (3.9 to 4.2) | 4.2 (3.8 to 4.7) |
| With an emitter, today | 17.6 (17.1 to 17.9) | 15.6 (14.8 to 15.8) |
| With an emitter, prototype | 9.7 (9.2 to 10.0) | 7.2 (6.3 to 7.4) |

A reach adds nothing to the last row. In another set of 5 runs it was 8.8 and 5.8 with one, and 8.8 and 6.3 without.

**The right place of smoke has a price.** The first prototype let smoke rest only with a reach, and it came back in a heap. That took 6.3 ms a tick where this takes 8.8. Most of the difference is to work out the place of 450 births in each tick.

| All 1,000 in view, 3 runs | Tick | Frame |
| --- | --- | --- |
| Sprite and bar, today | 8.4 (8.2 to 8.7) | 9.2 (9.2 to 9.5) |
| Sprite and bar, prototype | 8.3 (7.6 to 8.7) | 11.0 (10.3 to 11.6) |
| With an emitter, today | 17.4 (17.3 to 18.5) | 15.7 (15.1 to 16.7) |
| With an emitter, prototype | 20.3 (18.5 to 20.7) | 18.6 (16.9 to 18.7) |

| The frame of a cut, all units come back, 3 runs | Today | Prototype |
| --- | --- | --- |
| 1,000 with sprite and bar, first cut | 8.8 (8.6 to 14.6) | 16.5 (15.5 to 21.6) |
| 1,000 with sprite and bar, later cuts | 8.2 (7.7 to 8.2) | 13.0 (12.5 to 14.2) |
| 1,000 with an emitter, first cut | 14.6 (13.3 to 14.6) | 42.0 (40.8 to 43.0) |
| 1,000 with an emitter, later cuts | 14.6 (13.9 to 15.7) | 32.3 (31.1 to 32.8) |
| 100 with an emitter, first cut | 1.0 (1.0 to 2.2) | 5.4 (4.4 to 5.4) |
| 100 with an emitter, later cuts | 1.0 (1.0 to 1.4) | 3.1 (2.8 to 3.3) |

**Why a cut costs what it does.** About 20,000 particles are born and moved in that one frame, and 1,000 clips go on. Their way is worked out from a formula, so no tick is played again. A picture at 60 a second has 16.7 ms, so a cut to 1,000 smoking units drops a frame or two. A cut to 100 adds 2 to 4 ms.

**As it is built, next to `main` at 0376771.** Three runs each, taking turns, with a script of its own, so these numbers do not compare with those above. Medians in ms:

| 1,000 units | Tick, `main` | Tick, built | Frame, `main` | Frame, built |
| --- | --- | --- | --- | --- |
| One in ten in view | 9.1 | 4.2 | 10.1 | 4.1 |
| One in ten in view, with smoke | 18.9 | 10.1 | 15.9 | 7.0 |
| All in view | 9.2 | 8.2 | 9.9 | 10.4 |
| All in view, with smoke | 17.6 | 19.8 | 15.1 | 17.8 |
| A cut to all of them | | | 10.4 | 13.2 |
| A cut to all of them, with smoke | | | 16.1 | 34.2 |

1,000 enemies that think took 3.1 ms a tick without `awakeNear`, 3.7 with a turn in each tick, 2.2 in each 4th, 1.4 in each 8th, and 0.8 with nobody near. That is one run.

`pnpm run bench:offscreen` measures the same cases now. `node bench/offscreen.ts page` is the part that runs on earlier versions too.

## How it was chosen

| Design | Why not |
| --- | --- |
| **A bare reading**, as the issue words it | It saves nothing, as measured above. Each view would have to wire two or three things |
| **Let `Node.process` rest too** | Built. Pop-ups that counted down in one and then freed themselves piled up to 100 and not 29 |
| **Let `Node.frame` rest too** | Built. A camera that is eased in there froze for good once its runner left the picture |
| **A box**: `Draw2D.item({ bounds })` or `Draw2D.bounds(box)` | Both were built. A box has to turn with the node and differs between the plane and space |
| **Work out the size from what a node drew** | It has to ask for that, which is most of the cost. What is certain before is used |
| **A camera that wakes nodes of the game**, as in Godot | Two machines would disagree. See above |
| **Bursts of `Node.timeScale`**, as 0, 0, 0 and then 4 | Built. It writes the clock in each burst and asks in each tick, so 1,000 enemies took 6.1 ms and not the 2.8 of doing nothing. Bodies moved in jerks |
| **A call of its own for how often**, beside `awakeNear` | How often and never are one question. Two calls could contradict each other |
| **A `reach` on each shape**, and none on the node | Text and a hand paint would each repeat it. An animation, a reading `inView` and what is below have no shape to say it on |
| **Let each renderer leave things out** | By then the node was asked and the animation has stepped |
| **`Browser.inView`**, beside `Browser.visible` | Built, and dropped. It compiled in a game and only threw when it ran |
| **A reach that is bound** | Built, and dropped. It is asked in each frame for each node |

### Where the calls come from

Three designs were made apart from each other and built. All came to the same idea: the node says its size, the picture decides, and a game cannot ask. A judge who had made none of them ran 19 cases on each and compared them with a unit that never rests. That judge was the same kind of reader as the makers, so it may share their blind spots.

| Part | From |
| --- | --- |
| The radius, the rule of what may rest, catching up, smoke that stays | The second one, which is the base. Only its lights were wrong in the 19 cases |
| The reading that the call gives back, and lights that reach from anywhere | The third one |
| A page without a reach takes the old path, and the count of what goes on below a node | The first one |
| One walk for what is in view and what is not | New. A lamp below a node out of view has to stand where it is, and the walk of the base had no places |

### Four questions, each built three times

The first prototype left four questions open. Three more were built from it, apart from each other, and each answered all four. None of them changed a call or asks more of an author.

| Question | Answer | What was built and dropped |
| --- | --- | --- |
| **Can steady smoke rest by itself?** | Yes. It notes each birth and is exact | A trail of places while it rests, which gives similar smoke and not the same, 1 to 2 px off. A place in each 4th tick with lines between, which puts puffs along the way of a teleport |
| **What if a timer starts between two turns?** | The clock goes on between them, so it counts from that moment | Storing when a timer is due. It broke older recordings |
| **Can a tick look at fewer clocks?** | Each clock knows its next turn, so a look is one comparison | A list of nodes by their next turn, which this design had guessed to be the answer. It saved nothing: the look at 1,000 clocks takes about 0.006 ms. Rows of numbers beside the nodes, which are made anew whenever a node comes or goes |
| **Who smooths what a page shows between two turns?** | The page, once for each match | Smoothing for each view, as before. What a body carried lagged behind it. A place in the game was not built, because each commit would grow by it |

All three makers came to the last answer, and to a timer that is never early.

The **third** one is the base. It alone gives back the same smoke. A judge who had made none of them gave it 24 points, and 23 and 21 to the others, and named faults in each. The makers and the judge were the same kind of reader, so they may share blind spots.

| Part | From |
| --- | --- |
| Smoke, the clock, the short look | The third one |
| A node that has just joined, and a clock that made the page take its own values for a guess | The idea and the tests of the second one. Its own way lost time when a node slowed down, so it is done in another way |
| A short list of members is read without a search tree. Who is entered in a tick, as a test | The first one |
| A way that starts where the node was last seen, and telling two nodes with one number apart | New. All three failed there. At 20 pictures a second each moved in uneven steps, and after a correction an enemy could be drawn hundreds of px away for a moment |

## What was checked

On the combined prototype, not only on its parts:

- **The same picture.** For 500 frames with a camera that jumps, mirrored scales, slowed time and bursts, a page that rests and one that never does show the same, to a millionth of a pixel. That holds with a reach and with nothing said.
- **Smoke.** Seven ways, such as a corner, a circle, a teleport, and a camera that cuts to the trail but not to the emitter. With a fixed and with a bound rate the picture is the same in each of 320 ticks.
- **Turns.** An enemy with fewer turns is at each of them exactly where one is that has all of them, through a pause and with ones that join later. This holds in space too.
- **Between two turns.** A stun, a tween, a timeline and a cooldown that begin there say the same as with a turn in each tick. No timer is early.
- **Rollback.** From every tick, and from a checkpoint at every tick, a game with tiers ends with the same bytes, in the plane and in space, also while enemies change tier.
- **A room with late packets.** Two machines and 14 rollbacks. All 406 ticks that both had confirmed were the same.
- **Stutter.** The speed on the page is even at 20, 30, 50, 60, 75 and 144 pictures a second, with a turn in each 4th and each 8th tick. An enemy that comes near catches up at 0.9 to 2.6 times its speed. In the room a correction moves one by -0.35 to 0.75 in a tick where 0.20 is even, and by 0 to 0.40 without tiers.
- **Corrections.** Two players who each spawn an enemy in the same tick, 2,000 px apart, never see one drawn at the place of the other.
- **Tests.** All 1,788 unit tests pass, 62 of them new, and so do 208 browser tests of what draws, follows and has controls. Both type checks are clean.
- **Broken on purpose.** 15 faults were put in for this round, such as smoke born at the wrong place and a timer that forgets the time since the last turn. A test catches each. Two were missed at first, and have a test now.

**What a review found once it was built.** Somebody who had not written it tried to break it, and found seven faults. None was in a rollback. Each has a test now:

- `Draw3D.reach` always said "in view" when the page also drew something in the plane.
- Clips of the game that follow each other lost the rest of a turn. With a turn in each 8th tick, 30 clips ended where 48 should have.
- A clip that rested could come back as the wrong one of a chain, when its speed or its time scale was not 1. A chain now rests only while its time goes evenly, and for 60 ticks at most.
- `Node.delta` of a node that had just joined had time from before that, if time stood still in between.
- A pause in the tick of a turn took that turn away. If time went on in every second tick only, some nodes never had one.
- A unit that walked further in one turn than it is wide counted as one that stands, and others walked into it.
- A unit on a cart seemed to brake at each of its turns.

Not checked: a real game played by a person, a frame rate in a browser, phones, Firefox and Safari, more than two machines in a room, memory, shadows, a crossfade while a node leaves, and the e2e tests. Pixi, vgpu and gpu pass their own tests, and none of those has a reach in it.

## Open

1. **The frame of a cut.** With smoke it is dearer than in the first prototype, because smoke now rests everywhere. Going lower means to bring back less than there was, or to spread it over some frames. Both can be seen, so neither is proposed. Noting births only below some number of emitters would be a way back.
2. **The name.** Since [#1039](https://github.com/lucasthevenet/arcadekit/pull/1039) a light has a `reach` too, for how far it shines. Both are a distance from a node, but one is a prop of a light and this is a call. If that reads badly, `extent` is free.
3. **Tweens and timelines** could rest in the same way. Signals hang on their ends, so they go on for now.
4. **A distance that fits the screen.** `awakeNear` takes a number, and nothing compares it with what a camera shows. The devtools could draw both.
