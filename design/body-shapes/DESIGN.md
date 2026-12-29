# Body shapes: polygons, hulls and meshes

Status: **all steps are built**. The numbers below come from a prototype, unless they are about a step that is built. This is C30 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Today" below is 821b08b8.

A number in this document was measured on the prototype or on Rapier 0.21, unless it says "estimate".

## In short

1. There are three new shapes: `Shape.polygon` in 2D, and `Shape.hull` and `Shape.mesh` in 3D.
2. A polygon may be concave. The Rapier package cuts it into triangles, and a game never sees them.
3. A mesh is a surface without an inside. Only fixed and kinematic bodies take one, and the types say so.
4. A mesh is held as text, so a checkpoint stays a plain value.
5. **A bug came first.** A match with `Shape.compound` bodies could end as `desynced` when nothing went wrong. The new shapes would make that common. Step 1 fixed it.
6. A mesh costs time and bytes in every tick. A player cannot join over the default limits when the mesh has more than about 4,000 triangles, or about 800 over WebRTC.

## The bug that came first

A match compares a hash of the whole checkpoint every 60 ticks (`internal/kernel/timeline.ts:374`). The checkpoint holds the bytes of the solver.

When a body made of parts touches something, Rapier can write other bytes after a restore. The motion is the same, but the hash is not. A client that rolls back restores its world. The host never does.

This happened without any new shape:

| Match of two pages, 3 ticks of latency | Result |
| --- | --- |
| Boxes | Live through 32 rollbacks |
| Dumbbells made with `Shape.compound` | `desynced` in tick 63 |

The likely cause is the order of a hash map inside Rapier. That is a guess. What follows is measured:

| In the world | Bytes after a restore |
| --- | --- |
| Boxes, balls, hulls and convex polygons, also on fixed meshes | The same |
| A compound, a polygon that was cut, or a kinematic mesh | Can differ |

**The fix.** A world with such a body starts each tick from its saved bytes. The bytes of a tick then follow from the bytes before it. In `step` of `packages/rapier/src/internal/runtime.ts`:

```ts
if (links.some(native.mixed)) world.free()
else keep(snapshot, { world, colliders })   // as today
```

`mixed` is true for the second row of the table. Of that row, only compounds exist today. With the fix, all five matches stay live through 32 rollbacks: boxes, dumbbells, hulls on a mesh, dumbbells on a mesh, and notched polygons on hills.

The price is one restore per tick, only in such a world. With 50 compounds on 10,000 triangles, a tick takes 3.6 ms and not 2.2. A level of one fixed mesh with plain bodies pays nothing.

The step that is built, with dumbbells on a slab and no mesh. Median of 600 ticks, and the middle one of three runs:

| Dumbbells | Before | Now |
| --- | --- | --- |
| 12 | 0.22 ms | 0.47 ms |
| 50 | 1.00 ms | 1.47 ms |
| 200 | 4.46 ms | 6.00 ms |

An older recording with compounds holds hashes of the old bytes. `Replay.run` names each of its checkpoints as `diverged`, although the bodies move the same.

A narrower rule was tried: only when two bodies of parts can touch. It is not enough. One compound among plain boxes on a slab differed in 3 of 150 scenes.

## The API

```ts
// arcadekit/physics/2d, Shape
/** A solid with this outline, in metres from the place of the body. Either winding, not closed. */
export const polygon: (points: readonly Vec2[]) => Shape

// arcadekit/physics/3d, Shape
export type Hull = { readonly kind: "hull"; readonly points: readonly Vec3[] }
export type Mesh = { readonly kind: "mesh"; readonly vertices: string; readonly triangles: string }
export type Part = { readonly shape: Primitive | Hull; readonly position?: Vec3; readonly rotation?: Quat }
/** Every shape with an inside. */
export type Solid = Primitive | Hull | Compound
export type Shape = Solid | Mesh
export const solid: Schema.Codec<Solid>      // beside `schema`, which is all of `Shape`

/** The smallest convex solid around these points. */
export const hull: (points: readonly Vec3[]) => Hull
/** A surface that stops a body from both sides. Three numbers per vertex, three indices per triangle. */
export const mesh: (of: { readonly vertices: ArrayLike<number>; readonly triangles: ArrayLike<number> }) => Mesh
/** The numbers of a mesh, checked. For a solver, or to draw it. */
export const read: (mesh: Mesh) => { readonly vertices: Float32Array; readonly triangles: Uint32Array }

// arcadekit/physics/3d, Body
export type Definition =
  | Common & { readonly kind: "dynamic" | "fixed" | "kinematic"; readonly shape: Shape.Solid; readonly sensor?: boolean }
  | Common & { readonly kind: "fixed" | "kinematic"; readonly shape: Shape.Shape; readonly sensor?: false }
```

`Common` is every other option of today. `Shape.compound` returns a `Solid`. `Body3D.area`, `castShape` and `overlap` take a `Shape.Solid`. No other public name changes.

What a game writes:

```ts
// 2D: a slope, and a body with a real notch
const slope = Body.fixed({ shape: Shape.polygon([{ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 2 }]) })
const corner = Body.dynamic({ shape: Shape.polygon([
  { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }, { x: 0, y: 2 }
]) })

// 3D: a rock, a hammer and a level
const rock = Body.dynamic({ shape: Shape.hull(corners), density: 2.5 })
const hammer = Body.dynamic({ shape: Shape.compound([
  { shape: Shape.cylinder(1, 0.05) }, { shape: Shape.hull(head), position: Vec3.unitY }
]) })
const cave = Body.fixed({ shape: Shape.mesh({ vertices: geometry.vertices, triangles: geometry.triangles }) })
```

`mesh` takes an object, because two arrays of numbers in a row are easy to swap. Its arrays are the ones that glTF and Three.js use.

## Which body takes which shape

| | Polygon (2D) | Hull | Compound with hulls | Mesh |
| --- | --- | --- | --- | --- |
| Dynamic | Yes | Yes | Yes | **No** |
| Fixed, kinematic | Yes | Yes | Yes | Yes |
| Sensor, `area` | Yes | Yes | Yes | **No** |
| Asked with `overlap`, `castShape` | Yes | Yes | Yes | **No** |
| Part of a compound | 2D has none | Yes | No, as today | **No** |
| Hit by rays, shapes and `slide` | Yes | Yes | Yes | Yes |
| Moved with `slide` | Yes | Yes | Yes | **No** |

One sentence explains the last column: a mesh has no inside. An open one has a meaningless mass, and `overlap` does not find what is wholly in it. A mesh inside a compound traps the WASM module.

The type refuses the first four. The last needs a `TypeError` in the adapter, because a fixed and a kinematic body share a type. A kinematic mesh that slides to a wall stops 0.33 m short.

`castShape` with a mesh would work. One rule is easier to remember than one exception.

## What is refused

The checks are in the schemas. They run in the constructor, in `Body.*`, and when a checkpoint is read. They see the numbers in 32 bits, as the solver does.

| Refused | What the author reads |
| --- | --- |
| An outline that crosses itself | `The outline of the polygon crosses or touches itself, from point 0 to 1 and from point 2 to 3` |
| An outline that is closed by hand | `Points 3 and 0 of the polygon are the same. Leave one out` |
| Fewer than 3 or more than 1,024 points in a polygon | `A polygon has at most 1,024 points, and this one has 1500. Cut it into several bodies` |
| Fewer than 4 or more than 256 points in a hull | `A hull has at most 256 points, and this one has 300. Take them from a simpler model` |
| A hull thinner than 1/100 of its length | `A hull is at least 1/100 as thick as it is long, and this one is thinner. For a plate or a beam use Shape.box` |
| An index without a vertex | `Triangle 0 of the mesh names vertex 3, and there are 3` |
| A dynamic mesh | `A mesh is a surface without an inside, so it has no mass. Give a dynamic body a hull, or a compound of hulls` |
| A mesh as a sensor | `A mesh is a surface without an inside, so nothing can be in it. Give an area or a sensor a hull, or a compound of hulls` |

- **The adapter checks each 3D body when it makes it.** A game can pass a literal to `Body3D.make`, or set `definition`, and no schema saw that. A wrong index, or a mesh in a compound, trapped the WASM module that all games share. Now the tick fails with a sentence, and the next game runs.
- **The limit of 1/100 keeps the faces right.** The prototype had 1/25, because Rapier finds a thin hull too light, by up to 30% at that limit. But its faces are right, down to about 1/300. So the package weighs the faces as a mesh, and the limit can be lower. The check estimates the length, so it refuses every hull below 1/200 and takes every one from 1/100 on.
- **Rapier needs help with a hull.** It makes wrong faces from points that nearly coincide, so the package keeps one of them. It turns small and very large compounds around the wrong axes, so the package weighs a hull as if it were of a middle size. With both, 64 of 1,065,487 random hulls differ from the volume of Three.js by more than 1%, and the worst by 30%. Most of those have points on a tilted grid.
- **A -0 is a 0.** JSON has no -0, and the bytes of the solver do. So a peer that joins would differ, and the package drops the sign from polygons, hulls and the parts of a compound.
- **The limits of points are about bytes.** A hull costs about 220 bytes per point and body in every tick.
- **A limit can go up later.** It cannot come down without breaking a game.

A mesh has no limit of triangles. The next section says what they cost, and a slow game may pay for more.

## How geometry is stored, and what it costs

A polygon and a hull are plain points, as the author gave them.

A mesh is two texts: Base64 of little-endian f32 and u32. `freeze` refuses typed arrays (`internal/data.ts:31`). Text is frozen, compared and saved as it is, and it holds exactly the numbers that the solver gets.

A session with one mesh and 50 crates:

| Triangles | Tick | Checkpoint | Size | The same with arrays of numbers |
| --- | --- | --- | --- | --- |
| 0 | 0.7 ms | 6 ms | 152 KB | |
| 2,048 | 0.8 ms | 6 ms | 738 KB | |
| 10,082 | 1.6 ms | 14 ms | 2,737 KB | 33 ms, 3,125 KB |
| 49,928 | 5.9 ms | 63 ms | 12,197 KB | 160 ms, 14,322 KB |

These are from one machine. Runs differ by about 15%.

- **Every tick saves the whole mesh**, because Rapier cannot leave a collider out of a snapshot. That is 1.7 MB at 10,082 triangles. The 300 ticks of the devtools then hold about 500 MB (estimate).
- **A checkpoint goes out every 60 ticks in a match.** At 10,000 triangles, 14 ms fits in a frame and 33 ms does not.
- **Advice for the guide:** stay below 10,000 triangles. Give the body a mesh of its own, and not the one that is drawn.

### Joining a match

A player who joins gets the checkpoint in one packet. A game with a larger one is `lost` with a `TransportFailure`. A real room with one mesh and one crate:

| Limit of a packet | Joins at | Fails at |
| --- | --- | --- |
| 1 MiB, the default | 3,872 triangles | 4,608 |
| 256 KB, the default over WebRTC | 800 | 1,152 |

A game can raise `maxPacketBytes`. Chromium sends no more than 256 KB in one message on WebRTC, so that limit is real.

Any large game meets this limit, with or without a mesh, so it should be an item of its own. The start of a match could go out compressed and in several packets. Gzip makes the 2,737 KB into 955 KB in 25 ms.

## What the Rapier package does

| Shape | In Rapier | Why |
| --- | --- | --- |
| Convex polygon, each corner turns 2° or more, each side 1 mm or more | `ConvexPolygon` | Half the time of triangles in a pile |
| Any other polygon, fixed or kinematic | `Compound` of `Triangle`, with `FIX_INTERNAL_EDGES` | Exact, and without seams |
| Any other polygon, dynamic | The same without the flag, and with its own mass | See below |
| Hull | `ConvexPolyhedron` | |
| Mesh | `TriMesh` with `FIX_INTERNAL_EDGES_TWO_SIDED` | Without seams, and solid from below |
| Compound, also of hulls | As today, without a flag | The flag makes round bodies sink. See below |

- **The rule of 2°.** Rapier drops a corner that turns by less than about 1.5°. It throws for a regular shape of 240 corners. Triangles are exact, so those outlines are cut.
- **A dynamic polygon that was cut gets no flag.** With it, Rapier throws the body up to 0.8 m into the air when it slides on a plain floor. Without it, the thin tips of stars in a pile sink into each other by 0.05 m and not 0.014 (median of 60 piles). A review of step 3 found this, after the prototype had missed it.
- **Its mass comes from the outline.** Rapier 0.21 takes the inertia of a `Triangle` about a corner. An L then has 5.83 and not 1.83.
- **The cut** is ear clipping in about 25 lines. It uses only `+ - *` and compares, so every engine cuts alike. In 30,000 random outlines none threw, and the mass was the area to within 8e-7.
- **Seams.** A body that slides over an inner edge can catch on it. The flags prevent that for cut polygons and meshes:

| Slides on flat ground | Speed at the start | Slowest without the flag | With it |
| --- | --- | --- | --- |
| 2D ball on a cut polygon | 8 m/s | 3.1 | 8.0 |
| 2D ball on a 2D `TriMesh` | 8 m/s | | 3.1 |
| 3D ball on a mesh | 12 m/s | 6.6 | 12.0 |

- **Two sides.** The one-sided flag costs less, but a body falls through a floor whose triangles face down. A mirrored model does that.

**Flat round bodies fall through a mesh.** This was found when the mesh was built. A body was dropped once from 2 m, turned at random, on hills of 40 m:

| Body | Fell through, of 413 |
| --- | --- |
| Hull with 4, 5 or 6 corners on a flat side, cylinder 0.5 or 0.12 m high | 0 |
| Hull with 8 corners on a flat side | 9 |
| 12, 16 and 32 corners | 66, 59 and 92 |
| Cylinder 0.05 and 0.02 m high | 6 and 9 |

A body that lies on the mesh has a gap of almost 0. Rapier then keeps four contacts at a distance of 0 that push nothing, so the body falls although it "touches". The one-sided flag has the same fault. Without a flag no hull falls, but then every body jumps at the edges, by up to 1.8 m at 12 m/s. A skin of 5 cm, `ccd` and four substeps help too little. Corners that are not level help much, but then a barrel is not the solid that its author drew. So the flag stays, and the guide has the table. 0.21 is the newest Rapier today.

**A mesh has a density of 0.** Rapier turns a body around the middle of its mass, and that of an open surface can be many metres away. A mesh that turned at 1 rad/s left its place by 8 m in two seconds.

**A 3D compound keeps its seams.** The flag removes them, and a ball at 8 m/s on a row of boxes then keeps its speed. But round bodies sink into a compound of stacked boxes or hulls. A block of 27 boxes, hit by a ball with a radius of 0.5 m:

| | Without the flag | With it |
| --- | --- | --- |
| Deepest | 0.08 m | 0.42 m |
| Longest time deeper than 5 cm | 2 ticks | 14 ticks |

Dumbbells that rolled down stairs came to rest up to 0.19 m deep with the flag, and 0.002 m without it. In the same test, a mesh and a cut polygon with their flags are as good as one solid box, as the ground. So the ground of a game is one large box or a mesh, and the guide says so.

## The `Solver` contract and old checkpoints

- No member of `Physics.Solver` changes. A solver with an exhaustive `switch` over the shapes stops compiling until it handles the new ones.
- Its docs get two sentences:
  - "The bytes of a step depend only on the snapshot before it, the rows and `dt`, and never on whether the world was live or restored."
  - "Throw a `TypeError` for a shape that you do not have."
- `version` stays `rapier2d/0.21.0/1` and `rapier3d/0.21.0/1`, because the layout of the bytes is the same. A checkpoint of today with compounds loads, and 60 ticks later its poses are the same to the last digit.
- An older program refuses a checkpoint with a new shape, because its schema does not know the kind.

## Where the points come from

`Shape.mesh` takes `position.array` and `index.array` of a Three.js geometry. A script can write its result to a JSON file, and `Asset.json(url, Shape.schema)` reads and checks it. That works on a server too.

Two readers are not in this item:

- **Tiled polygons.** The level reader drops the `polygon` of an object without a word (`level/tiled.ts:40`). This is small, and the best next item. Without it, authors type points by hand.
- **Collision meshes in a GLB.** The level reader takes metadata and never opens a buffer. This is larger.

## Steps

| | Where | Done when |
| --- | --- | --- |
| 1. The bug. **Built** | `rapier/src/internal/runtime.ts`, both `internal/engine.ts`, the docs of `Solver` | A match of dumbbells that rolls back has the checkpoints of one that never did |
| 2. Polygon as data. **Built** | `physics/2d/Shape.ts`, a new `physics/internal/outline.ts` | Each refusal has its sentence |
| 3. Polygon in Rapier. **Built** | `rapier/src/2d/internal/bodies.ts` and a new `outline.ts` | Mass is area for 1,000 random outlines. A ball keeps its speed. The notch of an L is empty. A match of stars on hills stays live |
| 4. Hull. **Built** | `physics/3d/Shape.ts`, a new `physics/internal/hull.ts`, `rapier/src/3d/internal/bodies.ts` | A cube of 8 points weighs and rests like the box, alone and in a compound. A thin hull weighs what it should |
| 5. Mesh. **Built** | `physics/3d/{Shape,Body,Body3D,Physics3D}.ts`, `rapier/src/3d/internal/{bodies,queries}.ts`, `internal/character.ts` | The type contract holds. A floor that faces down holds a body. A bad index fails one game only. `slide` of a mesh is refused |
| 6. Words. **Built** | `physics2d.md`, `physics3d.md`, changesets | The docs build and their examples compile |
| 7. Guards. **Built** | `scripts/sabotage-kernel.ts` | Each test fails when its rule is broken on purpose |

## Decisions

The maintainer agreed to these.

1. **A 3D compound does not get the flag against seams.** It was a step of this design until a test showed that round bodies sink.
2. **A mesh has no limit of triangles.** The guide has the numbers. A limit of 8,192 would tell an author sooner.
3. **The join limit does not block step 5.** A game that people join can stay below 800 or 4,000 triangles, or raise the limit. Larger starts are an item of their own.

## Not taken

| Alternative | Why not |
| --- | --- |
| Convex polygons only | Ground in 2D is almost always concave, and 2D has no compound |
| A polygon that becomes its hull | An L of area 3 becomes 3.5, and its notch is full |
| `convexDecomposition` of Rapier | It is approximate. A star of 1.76 m² becomes 2.11 |
| A mesh as arrays of numbers | Twice the time for a checkpoint |
| A mesh by name or hash, outside the checkpoint | A checkpoint would no longer be enough to go on from |
| The solver bytes left out of the hash | It also fixes the bug, but then no peer notices a solver that went wrong |
| The mesh cut out of the snapshot bytes | A checkpoint at 10,082 triangles was 537 KB and not 2,392 in one prototype. It depends on the byte layout of Rapier. If it comes later, it needs a new `version` |
| The name `Shape.convex` | `hull` says that points inside are dropped |

Left out: heightfields (C9), a compound in 2D, one-sided platforms, a material per triangle, and the scale of a shape.

## How it was chosen

Three designs were made apart from each other, each with measurements. All three have concave polygons, meshes for fixed and kinematic bodies only, a mesh as text, the two-sided flag, and the fix of the bug as the first step.

| Design | Verdict |
| --- | --- |
| 3 | **The base.** It had a working prototype, and the only rule for the restore that held in every test |
| 1 | From it come the two members of `Definition`, the check in `read`, the limit of the thickness of a hull and the refusal of `slide` |
| 2 | From it come the numbers about joining, the limit of 1,024 points and the sentence for `Solver` |

No independent judge compared them, because none from another vendor was available. The combined design was prototyped and tested again instead.

## What was checked in the prototype

The prototype still had the flag on 3D compounds.

On the combined prototype:

- The 63 tests that the Rapier package has today pass, 2 of them in Chromium. So do 55 tests of physics, levels and ECS in the core.
- Five new tests pass, one for each match above.
- The type contracts of 2D, 3D and the new shapes compile.
- A session that resumes ends in the same checkpoint as one that did not stop, at all four sizes of the table.
- The join limits come from nine rooms that were run and read, not from tests that assert.

Not checked: the rest of the unit tests, the docs build, Firefox and Safari. The sabotage rules and the refusal of `slide` do not exist yet. The scripts of the measurements are not kept. The tests in the steps take their place.
