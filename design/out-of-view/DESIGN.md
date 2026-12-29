# Out of view: what nobody sees is left out by itself, and far nodes of a game have fewer turns

Status: **proposed, with a prototype that works.** This is C19 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Today" below is fe83f91. [The prototype](prototype.patch) is a patch with tests and a benchmark, for the plane and for three. Nothing in `packages/` changes yet.

## In short

There are three parts, as in Godot.

| | What it leaves out | What you write | Godot |
| --- | --- | --- | --- |
| **By itself** | Shapes with a certain size, animations that no picture asks for, and emitters that only burst | Nothing | Culling of canvas items |
| **`Draw2D.reach(12)`** | Text, what you paint by hand, steady smoke, and everything else below the node | How far it draws | `visibility_rect` |
| **`Spatial2D.awakeNear(Hero, 400)`** | Turns of the whole node in the game: its processes, timers and tweens | How near somebody has to be, and how often it has a turn further away | `VisibleOnScreenEnabler2D` |

1. The first two change only the picture. What comes back is where it would be if it had never rested. Only steady smoke of a node that moved is not, and that takes a reach.
2. The third changes the game, so the game decides it, and not a camera. It is the same on every machine.

Measured with 1,000 units of which 100 are in view, or near:

| | Today, tick and frame | Then |
| --- | --- | --- |
| Sprites and bars, with nothing written | 8.4 and 9.6 ms | 4.2 and 4.0 ms |
| The same with particles, and a reach | 17.8 and 15.8 ms | 7.0 and 4.8 ms |
| A game of enemies, each with `awakeNear`, the far ones never | 3.1 to 4.9 ms a tick | 1.0 to 1.5 ms |
| The same with all 1,000 far, and a turn in each 4th tick | 3.2 to 4.9 ms a tick | 2.3 to 2.8 ms |

**What it costs.** With all 1,000 in view a frame takes 9.6 ms and not 8.9. When a camera cuts to a crowd that was resting, that frame is dearer too. See [the numbers](#what-it-costs).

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
| `Particles`. Their speed and lifetime say how far they get | |
| `Box`, `Sphere`, `Plane` in three | `Mesh`, `Instances`, `Model`, and whatever has `castShadow` |

It follows the scales around it, and is tested with the camera of its own picture. A renderer says it with `shape(draw, { size: { from, radius } })`.

**An animation rests when the last picture did not ask for it.** It catches up as soon as anybody does, so this needs no size. One goes on when somebody listens to its markers, or when its `speed` is an Effect. Nobody can say later how fast that went. With a reach that one rests too, and comes back in another step of its walk.

**An emitter that only bursts rests as well.** It is empty until something bursts, and comes back exactly. One with a `rate` is not drawn out of view, but still goes on. What flows from a node that moves is left along its way, and nobody knows that way afterwards. Its smoke would be born where the node is now. That can be seen after a cut, so it takes a `reach` to accept it.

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
| Processes, timers, tweens, game animations, abilities, behavior trees | Go on at the turn | Stand still |
| Bodies | Move in each tick, at their own speed | Stand still, and are in the way |
| Signals, presses, messages | Are heard at once, so it can be hit. `Node.delta` is 0 there | The same |
| What a page draws of its place | Glides to where the last turn took it | Stands still |

- **They take turns.** The number of a node says which tick is its own, scattered so that a crowd of any make is spread. No tick has all of them.
- **The nearest member counts**, so with several players it is as awake as the nearest one makes it.
- **It changes tier right after a turn.** So nothing is lost or counted twice, and it may wake up to `every` ticks late.
- **It goes with `Node.timeScale`.** A pause holds in the middle of a turn, and the slowest `every` of a node and those above it counts.
- **One call for a node.** A second one is a `TypeError`. A tier that is nearer than the one before it, or has more turns, is a `RangeError`.

**Why not the camera, as in Godot.** Each player has another camera, and a server has none. If a camera woke the enemies, two machines would disagree about where they are. A replay would come out different for whoever looks elsewhere. The issue rules it out as well: it must not change the simulation. A distance between nodes of the game is the same everywhere and goes back in a rollback.

So the distance has to be larger than what a player can see. Otherwise enemies stand still in the picture. Nothing warns of that.

**This works today, but it saves nothing.** `Node.timeScale` with `Spatial2D.nearest` freezes in the same way. The core enters each node that stands still to find that out, and asks each its question as an Effect. The prototype looks before it enters, which helps every `Node.timeScale(0)`.

| 1,000 enemies, 100 near, ms a tick, 28 samples | Light ones | With five times the work |
| --- | --- | --- |
| Nothing stands still, today | 3.1 (2.9 to 3.4) | 4.9 (4.5 to 6.0) |
| Nothing stands still, prototype | 3.1 (2.8 to 3.8) | 4.9 (4.7 to 7.4) |
| `timeScale` with `nearest`, today | 4.7 (4.3 to 5.6) | 4.3 (3.8 to 4.8) |
| `awakeNear` on each enemy | 1.5 (1.3 to 1.9) | 1.0 (0.8 to 1.6) |
| All 1,000 far, a turn in each 4th tick, 8 samples | 2.3 (2.2 to 2.5) | 2.8 (2.6 to 3.1) |
| One question for each area of 50, today | 1.7 (1.6 to 2.0) | 1.9 (1.7 to 2.1) |
| The same, prototype | 0.9 (0.8 to 1.3) | 1.1 (1.0 to 1.4) |

The light ones ran first in each process, while its code was still cold, so the two columns do not compare with each other.

A turn in each 4th tick saves 28 to 42% and not 75%. The rest is the look at each clock in each tick, and the game around them. How that divides was not measured.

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
| Up to when an animation or an emitter has played | That one | When it steps or catches up |
| How fast a node goes, how often it has a turn, and what it is owed | The clock of that node, in the game | When one of them changes, and not at a turn |
| The way from one turn to the next in the picture | The page node that follows it | As it is drawn |

A node is in view when its tick is not before that of the page. **This mark never decides what is drawn.** Each frame tests that anew, with its own camera. The mark only says whether an animation works now or later, so a wrong mark costs time and shows nothing wrong.

## What a page writes

A sheep that rests while nobody sees it. Only the first line is new, and it is there for the dust:

```ts
class SheepView extends Node.Service<SheepView>()("SheepView", {
  make: Effect.fn(function*(_: Node.Observed<typeof Sheep>) {
    yield* Draw2D.reach(12)
    const { pose } = yield* Animation.add("Walk", Walk)
    yield* Draw2D.AnimatedSprite.add("Body", { image, pose, x: -8, y: -8, width: 16, height: 16 })
    yield* Draw2D.Particles.add("Dust", { capacity: 40, rate: 0.5, lifetime: [20, 40], speed: [0.2, 1], size: [1, 2] })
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
| Particles without a `rate` | Rest once none can be in the picture, unless a burst or a `drain` waits |
| Particles with a `rate` | Not drawn, and go on. With a reach they rest |
| `Node.process`, `Node.frame`, tweens, timelines, timers, signals, sounds | Go on |
| Cameras, a `layer` or a `viewport` below | Go on. Those pictures have their own view |
| Lights and fog in three | Go on, because they reach the picture from anywhere |
| Layout, focus and pointers of controls | Go on |

**What comes back**

1. **Animations** are at the frame where they would be. A strike that began and ended meanwhile is over. `pose`, `clip` and `play` catch up first, so nobody meets an old one.
2. **Particles** look as if the emitter had never stopped. What is older than the longest life is dropped, and what was born since then is worked out in one pass, from where the node is now. They are the same particles as if each tick had been played, but may lie in another order over each other. An emitter that is so full that it drops some may keep other ones.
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
| `node/time.ts` | A clock knows its turns and what it is owed. A process says that its time stands still, before its node is entered |
| `physics/internal/nodes.ts` | A body goes by how fast its node goes, and not by its turns |
| `page/poses.ts`, `page/follow.ts` | A place glides between two turns |
| `node/sight.ts` (new) | Whether a node was in the last picture, and the time of something that rests |
| `node/tree.ts` | A drawing `Reach`, the marks, a count of what goes on below a node, and which processes may rest |
| `page/scene.ts` | Tests a node before anything in it is asked. Below one that is out of view it only goes where the count says so. Leaves out a shape whose size is certain |
| `page/cameras.ts`, `camera2d.ts`, `camera3d.ts` | `sees`. A frame asks each camera once |
| `page/particles.ts`, `particles/pool.ts` | Catching up, and where all particles are |
| `animation/Animation.ts` | On a page it rests and catches up. In a game it never rests |
| `Draw2D.ts`, `three/Draw3D.ts` | The API, and `everywhere` for three lights and fog |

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
- **Smoke of a node that moved while out of view** is born where the node is now, and not along its way. That is only so with a reach.
- **A thing that a process moves by hand takes one long step at a turn**, and can pass through a thin wall. At 300 a second and every 4th tick that step is 20. A body does not, and `slide` looks at all of the way.
- **What is drawn far away is late** by up to `every` ticks, because it glides to where it is already. Only the place glides. A number that a view reads changes at the turns.
- **A timer that starts between two turns**, as when it is hit, counts from the last turn. So it is up to `every - 1` ticks early. This is read from the code and has no test.
- **The clock in a checkpoint has more fields**, so an old checkpoint of a game with a `timeScale` does not load. That follows from its schema and was not tried.
- **`inView` is about the last picture**, so in a `Node.frame` it is late by one after a cut.
- **three makes its objects again.** A model that comes back is cloned. In a script without a graphics card that took about 0.2 ms for 30 bones.
- **A camera written outside of arcadekit** has to add `sees`. It stops compiling, on purpose.

## What it costs

All in Node, without a renderer. 1,000 units with an animated sprite, a bar and an emitter each. Medians in ms, with the range over the runs. The builds took turns.

| 100 of 1,000 in view, 7 runs | Tick | Frame |
| --- | --- | --- |
| Sprite and bar, today | 8.4 (8.1 to 8.8) | 9.6 (8.7 to 9.9) |
| Sprite and bar, by itself | 4.2 (4.0 to 4.4) | 4.0 (3.7 to 4.2) |
| With an emitter, today | 17.8 (16.9 to 18.6) | 15.8 (14.5 to 16.0) |
| With an emitter that has a rate, by itself, 5 runs | 14.9 (13.8 to 15.7) | 8.6 (7.5 to 9.2) |
| With an emitter and a reach | 7.0 (6.1 to 7.4) | 4.8 (4.5 to 5.5) |

With a view that draws nothing a tick takes 2.6 ms. That and a tenth of the rest would be about 4 ms, so 7.0 is more than it should need. Why is not known.

**All 1,000 in view**, sprite and bar, 7 runs: a tick took 7.8 ms (7.2 to 8.9) and not 8.1 (7.8 to 8.8), and a frame 9.6 ms (9.0 to 10.0) and not 8.9 (8.5 to 9.8). A page whose game has no views takes as long as before.

| The frame of a cut, all units come back | Today | By itself | With a reach |
| --- | --- | --- | --- |
| 1,000 with sprite and bar, first cut, 7 runs | 7.4 (6.9 to 9.5) | 16.1 (14.3 to 18.4) | |
| 1,000 with sprite and bar, later cuts, 7 runs | 7.8 (6.7 to 8.5) | 12.5 (11.3 to 13.8) | |
| 1,000 with an emitter, first cut, 3 runs | 13.9 (13.5 to 15.3) | 23.9 (23.5 to 26.1) | 39.9 (35.9 to 40.1) |
| 1,000 with an emitter, later cuts, 3 runs | 15.3 (12.8 to 15.4) | 20.5 (18.8 to 21.7) | 30.9 (30.2 to 30.9) |
| 100 with an emitter, first cut, 3 runs | 1.9 (0.9 to 2.3) | 1.9 (1.8 to 2.2) | 7.3 (5.5 to 8.5) |
| 100 with an emitter, later cuts, 3 runs | 1.0 (0.9 to 1.0) | 1.4 (1.4 to 1.4) | 2.3 (2.2 to 2.4) |

The cuts were not measured again since emitters are left out by themselves. The runs with an emitter are from just before the test itself was made cheaper.

**Why a cut costs what it does.** The first prototype played up to 40 ticks of every emitter again, and started an effect for every animation. Now the way of a particle is worked out from a formula, only those that still live are moved, and a clip goes on by a plain function. What is left is mostly real work: about 20,000 births and 1,000 clips in one frame, and the memory for them. The first cut with 100 units did not get faster.

To run it again, apply the patch, then `pnpm run build:core` and `node bench/offscreen.ts anim+rect+dust+reach`.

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
| **Let steady smoke rest by itself too** | Built. It saved as much as a reach, 7.0 ms and not 14.9, but the picture was another one when the node moved |
| **Let each renderer leave things out** | By then the node was asked and the animation has stepped |
| **`Browser.inView`**, beside `Browser.visible` | Built, and dropped. It compiled in a game and only threw when it ran |
| **A reach that is bound** | Built, and dropped. It is asked in each frame for each node |

### Where the parts come from

Three designs were made apart from each other and built. All came to the same idea: the node says its size, the picture decides, and a game cannot ask. A judge who had made none of them ran 19 cases on each and compared them with a unit that never rests. That judge was the same kind of reader as the makers, so it may share their blind spots.

| Part | From |
| --- | --- |
| The radius, the rule of what may rest, catching up, smoke that stays | The second one, which is the base. Only its lights were wrong in the 19 cases |
| The reading that the call gives back, and lights that reach from anywhere | The third one |
| A page without a reach takes the old path, and the count of what goes on below a node | The first one |
| One walk for what is in view and what is not | New. A lamp below a node out of view has to stand where it is, and the walk of the base had no places |

## What was checked

On the combined prototype, not only on its parts:

- **The same picture.** Two pages with the same seed run for 500 frames, with and without a reach, with a camera that jumps, mirrored scales, slowed time and bursts of particles. What lies on the surface is equal to a millionth of a pixel, the step sounds are as many, and less than half is drawn.
- **Corrections.** In a room with late packets and more than 5 rollbacks, the view of a car that rests has the same pose and as many particles as one that never does.
- **The 19 cases of the judge.** All are as they should be, now with the lights. One changed on purpose: a shape off the picture that says nothing is now left out.
- **By itself.** The same 500 frames with nothing said, and with steady smoke from sheep that walk, show the same picture as a page on which nothing ever rests. With a reach the smoke differs, as said in the limits.
- **Turns.** 40 enemies in the second tier are at each of their turns exactly where one is that has a turn in each tick, also after a pause and with a scale below them. In no tick more than half of them have theirs. A body moves the same way in each tick, and stops at a wall.
- **Between two turns** an enemy is drawn at an even speed. When it comes near it catches up at less than three times its speed. Before that was eased it jumped by 3.5 ticks.
- **Standing still.** A game with `awakeNear` ends with the same bytes after a rollback to every tick and a checkpoint at every tick, with and without tiers. It is awake near either of two players.
- **Tests.** All 1,751 unit tests pass, 25 of them new, and so do 208 browser tests of what draws, follows and has controls. Both type checks are clean.
- **Particles in one pass.** For 144 mixes of drag, rate, capacity and time, each particle is where it is when each tick is played, to 8 decimals, and goes on in the same way. For a full emitter after a long rest only their number is compared.
- **Broken on purpose.** 14 faults were put in, such as catching up one tick short, lights that rest and a size that ignores its scale. Tests catch each. Another one, an animation that rests although it is seen, changes no picture and only moves work into the frame, so no test fails.

Not checked: tiers in space, which share their code with the plane, tiers in a room with late packets, a real game played by a person, a frame rate in a browser, phones, Firefox and Safari, shadows, a crossfade while a node leaves, and the e2e tests. Pixi, vgpu and gpu pass their own tests, and none of those has a reach in it.

## Open

1. **The rest of the peak.** Going lower means to bring back less than there was, such as a part of the smoke, or to spread it over some frames. Both can be seen, so neither is proposed.
2. **The name.** Since [#1039](https://github.com/lucasthevenet/arcadekit/pull/1039) a light has a `reach` too, for how far it shines. Both are a distance from a node, but one is a prop of a light and this is a call. If that reads badly, `extent` is free.
3. **The patch is for fe83f91.** On 8c46873 it conflicts in `three/Draw3D.ts`. The spot light that came with #1039 needs `everywhere` as the other lights have.
4. **Tweens and timelines** could rest in the same way. Signals hang on their ends, so they go on for now.
5. **A distance that fits the screen.** `awakeNear` takes a number, and nothing compares it with what a camera shows. The devtools could draw both.

### To settle by building it more than once

These are for the comparison that comes next. Each can change without a change to the calls above.

1. **Steady smoke by itself.** Its births could be laid along a line from where the node was to where it is. Then it might rest without a reach, for a trail that is nearly right.
2. **A timer that starts between two turns.** It could be told how long the last turn was ago.
3. **The look at each clock in each tick.** The core could keep the nodes by the tick of their next turn, and look at no other. That is where most of a turn in each 4th tick could still be saved, if the guess about the cost is right.
4. **What a page sees between two turns.** The place glides on the page now. The game could offer its last place instead, which costs a cell for each node.
