# Scale in the plane: how a page draws a node, and nothing else

Status: **built for all four renderers.** This is C12 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Before" below is 821b08b.

## In short

1. `Draw2D.item` takes `scale` and `pivot`. They draw a node with all below it larger, squashed or mirrored about a point.
2. Only a page has `Draw2D.item`. A game node with a scale does not compile, so bodies, saves and the network never see one. `Node2D.Pose` does not change.
3. On a page, `Node2D.pose` says where a node is drawn, with every scale around it. Particles, sounds and beams start there.
4. A renderer gets one new shape, `transform`, which puts shapes through a matrix. It is never given one that cannot be inverted.
5. A control takes `scale` too. It grows from its middle and keeps its room. A slider and a list follow the finger, also when they are mirrored.
6. `Node2D.toLocal(point)` is a point as a node sees it, for a beam or a gun that turns to its target.

## The cause

A place is `{ x, y, angle }`. A page could move, turn and fade a subtree, and not scale it. A squash had to change the props of every shape, one by one, and could not reach nodes that follow below it.

The easy fix is a scale in `Node2D.Pose`. But the pose is what the simulation, the bodies and the network share. A squash there changes the collision shape, or needs a rule for why it does not.

## The shape

```ts
/** How a node is drawn, with everything below it. */
export interface Item extends Seen { // Seen is { visible?, opacity? }
  /**
   * How many times as large it is, or that for each of its own axes. Below 0 it is mirrored, so `{ x: -1, y: 1 }` looks the
   * other way, and at 0 nothing is seen of it.
   */
  readonly scale?: number | Vec2
  /** The point that stays where it is when it is scaled, such as its feet. It is seen from the node, whose origin it is by default. */
  readonly pivot?: Vec2
}
// Every prop can be bound.
export const item: (props: Props<Item>) => Effect.Effect<void, never, Node.Making | Node.OnPage | Renderer2D>

// Node2D, in a game and on a page
/** Where a point is as this node sees it, which is how the node has to draw it. Nothing, while the node has no size. */
export const toLocal: (point: Vec2) => Node.Reading<Vec2 | undefined>

export interface Vocabulary<N> {
  /**
   * Draw shapes through a matrix, which can make them wider than high, lean them over or mirror them. It can always be
   * turned around, because what has no size is left out. A text and a round corner stay sharp, however large they get.
   */
  readonly transform: (key: string, matrix: Mat3, shapes: readonly N[]) => N
}

// arcadekit/ui, for every control
export interface Cell {
  /** How many times as large it is drawn, with all that is in it, from its middle. It keeps its room, and a pointer meets what is drawn. */
  readonly scale?: Bound<number | Vec2.Vec2>
}
```

The order on a node is always the same: its place, then its scale about the pivot, then what it draws and what is below it. The order of the calls does not matter for that. Two items on one node both count, and the first is the outer one.

Inside, a node hands this to the ones below it:

```ts
interface Frame {
  /** What each of its points goes through. */
  readonly matrix: Mat3
  /** How far it is turned without what a scale does to that. */
  readonly turn: number
}
interface Spot<P> {
  readonly here: P
  /** Missing until something scales it. Then `here` says all, and is computed as before. */
  readonly frame: Frame | undefined
}
```

| State | Owner | Written |
| --- | --- | --- |
| How much a hero is squashed | The game or the page, in a `Node.state` | By their own rules |
| The scale of a node | Nobody. It is asked before each frame | Never |
| Where a node is drawn | Nobody. It is worked out from the nodes above it | Never |
| Where a particle is | Its emitter, in the picture | On each tick |
| The room of a control | The layout | When it lays out. A scale does not count there |

## What a game writes

`body` is any drawing, such as `Draw2D.Rect.add(…)`.

| A game wants | It writes |
| --- | --- |
| A squash from the feet | `Node.box("Picture", Draw2D.item({ scale: squash, pivot: { x: 0, y: 16 } }), body)` with `squash = Effect.map(Node.between(hero.squash), n => ({ x: 1 + n, y: 1 / (1 + n) }))` |
| A pop | `Draw2D.item({ scale: Node.between(coin.size) })` |
| A flip | `Draw2D.item({ scale: Effect.map(hero.left, left => ({ x: left ? -1 : 1, y: 1 })) })` |
| A pulse | `Draw2D.item({ scale: Effect.map(Node.between(orb.beat), beat => 1 + 0.1 * Math.sin(beat)) })` |
| A button that swells | `UI.Button.add("Go", { label: "Go", scale })` |
| A beam to a target | `const end = yield* Node2D.toLocal(target)`, with `target` from `Node2D.poseOf` |
| A gun that turns to it | `Node2D.bind(Effect.map(Node2D.toLocal(target), to => to && { x: 10, y: 0, angle: Math.atan2(to.y, to.x - 10) }))` |

Do not take a flip through `Node.between`. It goes from 1 to -1 by way of 0, so the hero gets thin for a moment.

## How it behaves

1. **Different scales over a turned child.** The child leans over, as it does on a canvas. That is why a renderer gets a matrix and not two more numbers. A mirrored side is a scale below 0 and nothing special.
2. **A scale of 0.** The core leaves out what has no size, so no renderer divides by 0. Particles in the picture stay and go on. A camera below looks at the point where all has shrunk to. The nodes are still asked, so no crossfade starts and the focus stays. A renderer drops its objects then and makes them again after it.
3. **`pose` and `poseOf`.** In a game nothing changes. On a page they say where a node is drawn, and the angle is the way in which its x axis points. Below a mirrored fighter that is to the left, so a muzzle flash, particles and a sound go there without any code. A pose has no room for leaning, so a beam uses `toLocal`, or is drawn beside the scaled box.
   - **Particles** go the way that is drawn and not by the angle of the pose. Below a mirrored fighter, up is still up and right is left. One angle cannot say both, so each direction goes through the matrix by itself.
   - **What asks for itself.** A scale or a bound place can ask where its node is. The node is then where it would be without it, and a place leaves out the scale of its node too. So a gun can turn to its target. Before, that ended in "signals still answer each other", with or without a scale.
4. **`Camera`, `layer`, `viewport`.** A camera below goes to where its node is drawn. It keeps its zoom and is not turned over, because a pop should not zoom the world. A layer or viewport is a picture of its own, so no scale around it reaches it, as no place does. A scale on that same node does scale what is in it.
5. **Controls.** The layout gives each its room as if nothing were scaled. The rectangle for the pointer, a list that cuts, the focus ring, fields and HTML are where the control is drawn. At 0 no pointer meets it, and it keeps the focus. A slider that is mirrored or turned round begins where that is drawn, and a list goes as far as the finger, also under a camera that zooms.
6. **Sharp when large.** A text is made again for each power of two of its longer axis, as for a camera that zooms. Round corners, circles and lines are drawn from their numbers.
7. **Drawing by hand.** All that `Canvas.paint`, `Pixi.paint` and `Vgpu.paint` return is scaled. The `Placed` of a vgpu shader has a new `matrix`, which is exact. Its `x`, `y`, `angle` and `scale` stay, and are those of the x axis. The shaders of a node that has no size do not run, and neither does its `h.frame`.
8. **Several at once.** Scales in each other multiply. What follows a game node below a scaled view is moved by its real place, and that way is scaled too.
9. **Wrong numbers and cost.** A scale or pivot that is not finite is a `RangeError` that shows it, as for opacity. A page without a scale has one check for each drawing.

## What changes in each file

| File | Change |
| --- | --- |
| `Node2D.ts`, `node/place.ts` | `toLocal` |
| `node/tree.ts` | A drawing `Scale`, beside `Item`, and `answering`, which stops a place or a scale from asking itself |
| `page/standing.ts` | `Frame` and `Spot`, and one function `through` that everything uses to go further from a spot |
| `page/scene.ts` | Below a scale each drawing goes into the list by one matrix, and not by one for each node |
| `page/particles.ts`, `page/cameras.ts`, `audio/places.ts` | They ask for the spot, so an offset goes through the scale |
| `page/layout.ts`, `page/elements.ts` | The zoom of a control has two axes, it knows on which it is mirrored, and its size is known without dividing by them |
| `page/hands.ts` | A place in a control and the way of a scroll go by that |
| `Draw2D.ts`, `UI.ts` | The API |
| `Canvas.ts` | `transform` is a group. The edge of a round corner goes by the shorter axis |
| `Pixi.ts` | `transform` is a `Container` with `setFromMatrix`, which Pixi keeps as a scale and a skew |
| `gpu/quads.ts`, `vgpu/quads.wgsl` | See below |

**One matrix for each drawing.** Particles are in the picture, so they have to get out of what carries their node. Containers in each other would need the inverse of the scale, and at 0 there is none. So below the first scaled node nothing is nested: a shape has the product of the matrices on the way. What stays takes back where the list of that node is on the whole page, which has an inverse unless something around the surface is scaled to 0. A list that scrolls is the one exception, because its shapes must lie in one clip. What has no size there shows nothing anyway.

**The shaders.** A quad had a half size and a turn. It now has the way from its middle to its right side and to its lower side, which is as many numbers, and one more for how much wider than high it is made. With `D = across.x * down.y - across.y * down.x`:

```wgsl
let slope = vec4f(down.y, -down.x, -across.y, across.x) / D / ratio; // how fast `at` (-1 to 1) changes for each pixel
let reach = 1. / vec2f(length(slope.xy), length(slope.zw));          // pixels from the middle to the sides, straight on
// Any edge: its depth in some unit, divided by how fast that unit changes on the way out.
let pixels = depth / length(out.x * slope.xy + out.y * slope.zw);
```

A circle, a round corner, a line and a clip all use that. A clip is kept as the way back from the surface. Without a scale it is the same as before.

## Limits

- **Only put the picture in a scaled box.** A health bar or a view that follows in there is scaled too.
- **What a box paints is not in it.** All that `Node.box` declares is of the node that writes it, and that goes for `Canvas.paint` too. Paint in a small node in the box instead.
- **Fields and HTML** are not mirrored or turned by the browser. They take the box around the control, as they did for a turned one.
- **The arrow keys** of a mirrored slider still mean less and more, and not left and right.
- **A surface that shows a part of a page** shows no particles from inside a node that something outside of that part scales to 0.
- **A scaled node costs more.** 1000 nodes with two shapes each take 5.6 and 5.8 ms to draw to a canvas list, and 3.7 and 3.9 ms without a scale. These are the medians of two runs.
- **A scale that grows without end** makes a new picture of a text at each power of two.
- **Particles** keep their size and speed. Bind those too for a bigger fire.
- **A custom renderer** of `Draw2D.Renderer2D` has to add `transform`. This breaks it when it compiles, on purpose.
- There is no scale in space. `Draw3D` shapes have their own.

## How it was chosen

| Design | Why not |
| --- | --- |
| **A scale in `Node2D.Pose`**, as Godot has in its transform | It is in the simulation, so each body, save and message needs a rule for it. A pose would also have to lean over, and `relative` has no answer at 0 |
| **A list of effects on the picture**: `Draw2D.effect(shapes => shapes)` gets what is below as shapes and changes them | A really different shape, and the strongest one. But poses, cameras, pointers and sounds cannot see through a function, so all of them would be wrong below it |
| **A node `Draw2D.Scaled` or a function `Draw2D.scale({ by, x, y, pivot })`** | Built once. A second way to say how a node is drawn, beside `item`. It does nothing more |
| **Give renderers a scale for each axis, in groups in each other** | Built once, and simpler for a renderer. But particles then have to undo each group, and a scale of 0 needs a rule of its own |
| **A camera that goes by the place without the scale** | Built once. A match that is drawn 3 times as large then has its car at (200, 90) of a surface whose middle is (100, 50) |
| **`scale` on each shape** | It does not reach what is below, and each shape would need the pivot in its own numbers |
| **Give renderers `{ x, y, angle, scaleX, scaleY }`** | It cannot lean over, so a turned child of a squashed node is drawn wrong |
| **Containers in each other, with the inverse for particles** | No inverse at 0, which is where every pop begins |
| **A pose that ignores the scale** | Simple, but a flash is then beside the gun that is drawn. The game has that pose already |

### Where the parts come from

Three designs were made apart from each other and built. No second judge compared them, so the choice was made by one reader who ran them.

| Part | From |
| --- | --- |
| `Draw2D.item({ scale, pivot })`, `Cell.scale`, one matrix for each drawing, cameras, all four renderers | The second one, which is the base. The third one came to the same call by itself |
| `Node2D.toLocal`, the way of particles, sliders and lists below a mirror, particles on a part of a page | The third one. The base sent "up" down below a mirror |
| A gun that asks for its target in its own place | The question of the first one. The base failed there |
| Not taken | A second verb `Draw2D.scale`, one scale for each node, a public module for matrices, and an error of its own for a renderer without `transform`, which the types already refuse |

## What was checked

- **Pictures.** Four new scenes, with leaning, mirrored, nested and flat nodes, large text and lines, particles, a layer and controls. Pixi, vgpu and gpu draw each as a canvas does, by the same limit as all other scenes (0.05% of the pixels off).
- **A limit of that check.** Squashed to 0.08 of its height, a scene was off by 0.08 to 0.1% in all three. Several edges lie in one pixel there, and each renderer mixes them in its own way. The scene now uses 0.4.
- **Unit tests.** All 1535 pass, 17 of them in `node-scale.test.ts`. Among them: the pose in the game is the same while its view is squashed, particles go on at 0, and no matrix without an inverse is drawn.
- **In a browser.** 578 of 580 tests passed in the last run, and the two others are not about this change. "Gpu measures what a picture costs the card" compares two times, and failed 1 of 4 runs here and 2 of 4 on 821b08b. One test of the audio mix failed once beside another suite, and passed 3 of 3 alone.
- **Types.** `Node.simulation` refuses a node with a scale.
- **Sabotage.** The new rules break the change on purpose, and each is caught.
- **Cost without a scale.** `bench:follow` at 3002 nodes: 17.8, 18.7 and 19.7 ms per frame, against 17.4, 18.7 and 21.3 before, run in turns. So no difference can be seen. On the CPU, vgpu takes 0.14 ms for 1000 groups, which was 0.02.

Not checked: a real game played by a person, Firefox and Safari, and GPU time.
