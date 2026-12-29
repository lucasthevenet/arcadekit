# Out of view: a node says how far it reaches, and rests while nobody sees it

Status: **proposed, with a prototype that works.** This is C19 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Today" below is fe83f91. [The prototype](prototype.patch) is a patch with tests and a benchmark, for the plane and for three. Nothing in `packages/` changes yet.

## In short

1. `Draw2D.reach(12)` and `Draw3D.reach(2)` say how far what a node and all below it draw reaches from it, at most. That is all a page has to write.
2. While no camera shows any of that, its shapes are not asked for, and its animations and particles rest.
3. When it comes back, it is where it would be if it had never rested. Only the random places of particles differ.
4. The call gives back a reading, `inView`, for work of your own that only moves what is seen.
5. Everything an author wrote goes on: `Node.process`, `Node.frame`, handlers, timers, tweens and sounds.
6. Only a page has it. A game that asks what is in view does not compile, so no simulation can depend on a camera.

Measured with 1,000 units of which 100 are in view, a tick takes 7.4 ms and not 18.1, and a frame 5.5 ms and not 16.0.

**A cut to a crowd is dearer.** When a camera cuts to a crowd that was resting, all of it catches up in that frame. For 100 units that frame takes 2.4 ms and not 1.0. For 1,000 it takes 32 ms and not 15, but a page with that many in view is too slow for 60 frames a second today, too.

## The cause

A page asks every node for its shapes before each frame, and steps every animation and emitter in each tick. The core cannot leave one out, because it does not know how large it is. To find out it would have to ask for the shapes, and that is most of the cost.

The issue asks for "is it on screen". A game can answer that today with `camera.visible`, stop time with `Node.timeScale` and hide the node with `Draw2D.item({ visible })`. For the same 1,000 units that saved nothing, in one run of each:

| | Tick | Frame |
| --- | --- | --- |
| Nothing done about it | 20.1 ms | 16.9 ms |
| Time stops out of view | 19.0 ms | 16.3 ms |
| Time stops, and the node is hidden | 18.9 ms | 18.7 ms |

Asking one reading takes about 5 µs for each node in a tick and 10 µs in a frame, and the core still enters a node whose time stands still. So a bare reading would answer the question and miss the point of it. What was stopped also comes back in the past, and an emitter that is stopped never ends its `drain`.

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

// Renderer.nodes, for who writes a renderer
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

A node is in view when its tick is not before that of the page. **This mark never decides what is drawn.** Each frame tests that anew, with its own camera. The mark only says whether an animation works now or later, so a wrong mark costs time and shows nothing wrong.

## What a page writes

A sheep that rests while nobody sees it. Only the first line is new:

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
| Shapes and all their props | Not asked for |
| `Animation.add` | Rests, unless somebody listens to its markers or to `ended` |
| Particles | Rest once none can be in the picture, unless a burst or a `drain` waits |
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
| Nobody says a reach | As today |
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
| `node/sight.ts` (new) | Whether a node was in the last picture, and the time of something that rests |
| `node/tree.ts` | A drawing `Reach`, the marks, a count of what goes on below a node, and which processes may rest |
| `page/scene.ts` | Tests a node before anything in it is asked. Below one that is out of view it only goes where the count says so |
| `page/cameras.ts`, `camera2d.ts`, `camera3d.ts` | `sees`. A frame asks each camera once |
| `page/particles.ts`, `particles/pool.ts` | Catching up, and where all particles are |
| `animation/Animation.ts` | On a page it rests and catches up. In a game it never rests |
| `Draw2D.ts`, `three/Draw3D.ts` | The API, and `everywhere` for three lights and fog |

`sight.ts` must not be the first file that loads. `tree.ts` and `time.ts` import each other, and `@arcadekit/gpu` does not load when it is.

## Limits

- **A cut to a crowd is dearer than today.** See the numbers below. The first such cut of a page is the slowest, because its code is cold.
- **A page with all of its nodes in view** pays for the test and gains nothing. With 1,000 units its frame took 17.9 ms and not 16.2.
- **Nothing says that a reach is missing or too small.** One that is too small shows as a jump at the edge. An overlay in the devtools that draws the circles would help, and is not designed here.
- **A long thin thing** has a large circle, so it is asked for more often than it is seen. A box can be added to the call later without a break.
- **A shadow** reaches as far as it falls. A thing whose reach leaves that out loses its shadow at the edge.
- **`Gpu.show` gets nothing.** It has its own cameras. `Draw2D` on a page of `@arcadekit/gpu` goes through the core as elsewhere.
- **Smoke of a node that moved while out of view** is born where the node is now, and not along its way.
- **`inView` is about the last picture**, so in a `Node.frame` it is late by one after a cut.
- **three makes its objects again.** A model that comes back is cloned. In a script without a graphics card that took about 0.2 ms for 30 bones.
- **A camera written outside of arcadekit** has to add `sees`. It stops compiling, on purpose.

## What it costs

All in Node, without a renderer. 1,000 units with an animated sprite, a bar and an emitter each. Medians in ms, with the range over the runs. The builds took turns.

| 100 of 1,000 in view, 9 runs | Tick | Frame |
| --- | --- | --- |
| Today | 18.1 (17.3 to 19.0) | 16.0 (15.5 to 16.6) |
| With a reach | 7.4 (6.6 to 8.2) | 5.5 (5.1 to 6.1) |

With a view that draws nothing a tick takes 2.6 ms. That and a tenth of the rest would be about 4 ms, so 7.4 is more than it should need. Why is not known.

**Without a reach** a tick got 3.6% faster and a frame 1.2% slower, by the median of 9 pairs of runs. Together they are level.

| The frame of a cut, all units come back, 5 runs | Today | With a reach | Before it was made cheaper |
| --- | --- | --- | --- |
| 100 units, first cut | 1.0 (0.9 to 1.0) | 8.2 (5.1 to 8.6) | 7.0 (4.5 to 8.7) |
| 100 units, later cuts | 1.0 (0.9 to 1.6) | 2.4 (2.3 to 3.9) | 3.3 (3.1 to 4.7) |
| 1,000 units, first cut | 15.3 (14.4 to 16.4) | 39.0 (34.1 to 44.8) | 47.3 (43.0 to 51.3) |
| 1,000 units, later cuts | 14.9 (14.1 to 17.0) | 31.6 (30.0 to 32.9) | 41.3 (38.5 to 43.3) |

**Why a cut costs what it does.** The first prototype played up to 40 ticks of every emitter again, and started an effect for every animation. Now the way of a particle is worked out from a formula, only those that still live are moved, and a clip goes on by a plain function. What is left is mostly real work: about 20,000 births and 1,000 clips in one frame, and the memory for them. The first cut with 100 units did not get faster.

To run it again, apply the patch, then `pnpm run build:core` and `node bench/offscreen.ts anim+rect+dust+reach`.

## How it was chosen

| Design | Why not |
| --- | --- |
| **A bare reading**, as the issue words it | It saves nothing, as measured above. Each view would have to wire two or three things |
| **Let `Node.process` rest too** | Built. Pop-ups that counted down in one and then freed themselves piled up to 100 and not 29 |
| **Let `Node.frame` rest too** | Built. A camera that is eased in there froze for good once its runner left the picture |
| **A box**: `Draw2D.item({ bounds })` or `Draw2D.bounds(box)` | Both were built. A box has to turn with the node and differs between the plane and space |
| **Work out the size from the shapes** | It has to ask for them, which is most of the cost |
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

- **The same picture.** Two pages with the same seed run for 500 frames, with and without a reach, with a camera that jumps, mirrored scales, slowed time and bursts. What lies on the surface is equal to a millionth of a pixel, the step sounds are as many, and less than half is drawn.
- **Corrections.** In a room with late packets and more than 5 rollbacks, the view of a car that rests has the same pose and as many particles as one that never does.
- **The 19 cases of the judge.** All are as they should be, now with the lights.
- **Tests.** All 1,741 unit tests pass, 15 of them new, and so do 208 browser tests of what draws, follows and has controls. Both type checks are clean.
- **Particles in one pass.** For 144 mixes of drag, rate, capacity and time, each particle is where it is when each tick is played, to 8 decimals, and goes on in the same way. For a full emitter after a long rest only their number is compared.
- **Broken on purpose.** Six faults were put in, such as catching up one tick short, lights that rest and a wrong pull of gravity. Tests catch each.

Not checked: a real game played by a person, a frame rate in a browser, phones, Firefox and Safari, shadows, a crossfade while a node leaves, and the e2e tests. Pixi, vgpu and gpu pass their own tests, and none of those has a reach in it.

## Open

1. **The rest of the peak.** Going lower means to bring back less than there was, such as a part of the smoke, or to spread it over some frames. Both can be seen, so neither is proposed.
2. **The name.** [#1039](https://github.com/lucasthevenet/arcadekit/pull/1039) proposes `reach` for how far a light goes. Both are a distance from a node, but one is a prop of a light and this is a call. If that reads badly, `extent` is free.
3. **The spot light of #1039** needs `everywhere` as the other lights have, whichever lands first.
4. **Tweens and timelines** could rest in the same way. Signals hang on their ends, so they go on for now.
