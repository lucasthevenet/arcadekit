# Ground with hills: a grid of heights that a match can carry

Status: **a design with a prototype.** This is C9 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). Nothing in `packages/` has changed yet.

The numbers were measured on the prototype unless the text says otherwise. The machine is a Xeon at 2.3 GHz with Node 22, on one core. Times are medians, and they moved by up to 40% between runs, so compare them only within a row.

## In short

1. `Shape.heightfield` makes ground from a grid of square cells and a height for each corner. Fixed and kinematic bodies take it, as they take a mesh.
2. It is data, with 16 bits for each corner. A player can join a match with 440 by 440 cells. With `Shape.mesh` that ends at 103 by 103.
3. `Shape.groundAt` gives the height and the normal at a place. It needs no solver and no tick, so a game can place things in `make`.
4. `Shape.sculpt` changes heights during a game, for a crater or a road.
5. `Shape.read` gives the triangles to draw. Bodies touch the same ones, to 0.11 mm.
6. The solver uses the `HeightFieldShape` of Jolt. Bodies behave as on a mesh with the same triangles, and Jolt builds it about 19 times as fast at 256 by 256 cells.

![Hills with trees, and crates that slid into a crater](look.png)

The trees were placed by `groundAt`. The crater was dug by `sculpt`, two seconds after the crates landed.

## The API

```ts
// arcadekit/physics/3d, Shape
export type Heightfield = {
  readonly kind: "heightfield"
  readonly cell: number; readonly columns: number; readonly rows: number
  /** Metres in one step of a height. A power of two, chosen by `heightfield`. */
  readonly step: number
  /** Base64 of a 16-bit number for each corner. */
  readonly heights: string
}
/** The shapes without an inside. */
export type Surface = Mesh | Heightfield

/**
 * Ground with hills. It is `columns` cells wide along X and `rows` along Z, and the place of the body is in its middle.
 * `height` is asked once for each corner, by its place in metres and by its number from 0. Return `null` for a hole.
 * Calculate with `arcadekit/math`, because `Math.sin` can differ between browsers.
 */
export function heightfield(options: {
  /** Side of a cell, in metres. */
  readonly cell: number
  readonly columns: number
  readonly rows: number
  readonly height: (x: number, z: number, column: number, row: number) => number | null
}): Heightfield

/** The ground above or below a place, in the space of the body. None outside of the grid and in a hole. */
export const groundAt: (ground: Heightfield, place: { readonly x: number; readonly z: number }) =>
  Option.Option<{ readonly height: number; readonly normal: Vec3.Vec3 }>

/** The same grid with other heights. A height that is returned as it was stays as it was. */
export const sculpt: (ground: Heightfield, change: (
  height: number | null, x: number, z: number, column: number, row: number
) => number | null) => Heightfield

/** The triangles of a surface, for a solver or to draw it. Today it takes only a `Mesh`. */
export const read: (surface: Surface) => { readonly vertices: Float32Array; readonly triangles: Uint32Array }
/** The height of each corner, one row along X after another, and NaN in a hole. For a solver, or a map. */
export const heights: (ground: Heightfield) => Float32Array
```

`Shape.Shape` gains a member, so a `switch` over all shapes has to handle it. The contract of a `Solver` stays as it is.

## What a game writes

```ts
const pattern = { size: 60, octaves: 4 }
const hills = Shape.heightfield({
  cell: 1, columns: 200, rows: 120, height: (x, z) => 6 * Noise.simplex(7, pattern, x, z)
})
const body = yield* Body3D.make(Body.fixed({ shape: hills, friction: 0.8 }), Vec3.zero)
```

| A game wants | It writes |
| --- | --- |
| A tree on the ground | `const { height, normal } = Option.getOrThrow(Shape.groundAt(hills, { x, z }))` |
| Heights from a picture | `height: (_x, _z, column, row) => pixels[row * 201 + column]! * 0.1` |
| A cave mouth, or an island that is not a rectangle | `null` from `height`, there |
| To walk on it | `body.slide(velocity, { snap: 0.2 })`, as on any floor |
| A crater | `body.definition.set(Body.fixed({ shape: Shape.sculpt(ground, change) }))` |
| To draw it | A `BufferGeometry` with `vertices` as `position` and `triangles` as index, for `Draw3D.Mesh` |

`raycast` cannot place things in `make`, because it finds nothing before the first tick.

A view should follow `body.definition` and draw its shape. A second state for the ground would put one more copy into every checkpoint.

## The rules

| Rule | Exact meaning |
| --- | --- |
| Origin | The place of the body is in the middle of the grid, at height 0. Corner 0 has the smallest X and Z |
| Cut | Each cell is two triangles. They meet on the line from the corner with the smallest X and the largest Z to the one opposite. A `PlaneGeometry` that lies flat has the same cut, the same index and the same corners |
| Grid | `columns` and `rows` can differ, up to 1,024 each. Cells are square |
| Steps | A height is a whole number of steps. With 1 m cells a step is 1 mm for ground up to 32 m, 2 mm up to 64 m and so on. The step follows the size of a cell |
| Holes | A triangle with a corner without a height is not there |
| Bodies | Fixed and kinematic ones. Not a dynamic body, a sensor, an area, a part of a compound or the shape of a query, and `slide` does not move it. This is the rule of a mesh |
| Sides | It stops bodies from above and from below |

A step is a power of two. So every height is exact in 32 bits, and the solver gets what `groundAt` reads. `sculpt` moves no other corner. There is one exception. When the highest place outgrows the step, the step doubles, and the other corners move by half of the new one at most.

The ground is part of the definition of a body. So it is in checkpoints, it rolls back, and it has no clock of its own.

## What is refused

| Refused | What the author reads |
| --- | --- |
| A height that is no number, or a wrong index | `The height at column 2, row 1 is undefined. For a hole return null` |
| A height out of reach | `The height at column 0, row 0 is 1000000, and with cells of 1 m it is at most 32767. Make the cells larger` |
| More than 1,024 cells along a side | `A heightfield has at most 1024 cells along a side, and this one has 5000 by 24. Make the cells larger` |
| No triangle at all | `The heightfield has no ground, because each of its cells has a hole at a corner` |
| A text that was changed | `The heights are not the text of 775 numbers. Make it with Shape.heightfield` |
| A dynamic body | `A heightfield is a surface without an inside, so it has no mass. Give a dynamic body a hull, or a compound of hulls` |
| A sensor, or `slide` of one | The sentence of a mesh, with `heightfield` for `mesh` |

The checks are in the schema, so they also run when a checkpoint is read.

## What it costs

A game with ten crates (`carry.ts`):

| Ground | Checkpoint | Write it | Fingerprint | Start from it |
| --- | --- | --- | --- | --- |
| 64 by 64 cells | 30 KiB | 0.4 ms | 0.7 ms | 2.3 ms |
| 128 by 128 | 95 KiB | 0.5 ms | 1.0 ms | 3.0 ms |
| 128 by 128 as a mesh | 1,552 KiB | 7.4 ms | 16 ms | 38 ms |
| 256 by 256 | 352 KiB | 1.5 ms | 3.6 ms | 9.9 ms |
| 440 by 440 | 1,021 KiB | 3.6 ms | 9.5 ms | 26 ms |

A match over a network takes the fingerprint once in 60 ticks, so large ground is a small stall each second. A tick itself took about 0.1 ms on each of these grounds.

The largest ground with which a player still got into a real room:

| Limit of a packet | Heightfield | Mesh |
| --- | --- | --- |
| 1 MiB, the default | 440 by 440 | 103 by 103 |
| 256 KiB, over WebRTC | 216 by 216 | 50 by 50 |

Every checkpoint holds the ground twice: in the node of the body, and in the frame of the solver. Decision 3 is about that.

## What the Jolt package does

It gives the heights to a `HeightFieldShape`. The alternative was a `MeshShape` made from the same data.

| | Field | Mesh |
| --- | --- | --- |
| Build 256 by 256 cells | **6.8 ms** | 131 ms |
| Memory of it, in an earlier build of the prototype | **306 KiB** | 1,806 KiB |
| Tick, 500 boxes that stay awake | 5.5 ms | 5.5 ms |
| Farthest from `groundAt`, 20,000 rays on each of three grounds | 0.11 mm | 0.27 mm |
| Bodies lost, 413 each of 7 shapes that are not thin, dropped at 0 to 100 m/s | 0 | 0 |
| Slides at 8 m/s over flat cells, without friction | 8.00 m/s, hops up to 0.6 mm | 8.00 m/s, hops up to 0.7 mm |

The field wins when a player joins and when the ground changes. Everywhere else the two are alike.

- **16 bits for each sample, in blocks of 2.** With 8 bits the ground was 10 to 17 mm off, and no tick got faster.
- **Turned by 90 degrees.** Jolt cuts its cells the other way, and that cannot be set. Without the turn, bodies stood up to 326 mm off a `PlaneGeometry` with the same heights. A `RotatedTranslatedShape` around the field gives the other cut. It showed in no build, ray or tick.
- **Filled up to a square.** Jolt takes only square grids. The rest is a hole, which costs memory in the solver and nothing in a checkpoint. A strip of 1,024 by 32 cells takes the 5 MB of the full square.
- **Kinematic too.** Jolt says that a field must be static, as it says of a mesh. The package gives both a mass of its own, and a deck that moves carries what stands on it.
- **The version stays.** The bytes of the solver hold no shapes. A checkpoint from before the change went on to the same bytes 100 ticks later. An older program refuses a checkpoint with a heightfield.

## What a game author has to know

- **Use one ground for the whole land.** Bodies hop where two bodies meet, whatever their shapes are. Of 40 balls that slid at 8 m/s over the border of two flat grounds, 17 hopped, by up to 6 cm. It was 17 on two meshes and 18 on two plain boxes. On one ground none did. On a slope of 1 in 5 most boxes hopped, by up to 11 cm.
- **Raising the ground can bury bodies.** A box of 1 m came back up when the ground rose by 0.45 m, and fell out of the world from 0.55 m. Move the bodies up in the same tick.
- **Digging has a price.** With 128 by 128 cells it takes 1.8 ms to `sculpt` and 2 ms more in the tick. With 256 by 256 it is about 7 and 7. A rollback over it pays again.
- **Very thin things can fall through**, as through a mesh. Of 413 planks of 5 cm that dropped from 2 m onto steep hills, 3 to 12 did. At 100 m/s it was 52, and 42 on the mesh. In a gentle drop none of 10 cm did.
- **Large bodies want large cells.** A box of 20 m on cells of 25 cm takes 1.5 ms a tick, as it does on a mesh. On cells of 1 m it takes 0.1 ms.
- **`groundAt` is in the space of the body.** For a body that is moved or turned, take its pose off first.

## Steps

| | Where | Done when |
| --- | --- | --- |
| 1. The data | `physics/3d/{Shape,Body}.ts`, a new `physics/internal/heightfield.ts` | Each refusal has its sentence. `groundAt` agrees with every triangle of `read`. `sculpt` changes only the corners that it should |
| 2. The solver | `jolt.cpp`, `jolt/src/3d/internal/{shapes,world,queries}.ts` | Rays find the ground at `groundAt` to 1 mm, also when the body is turned. A hole lets things through |
| 3. Matches | `jolt/test/heightfield.test.ts`, `jolt/test/matches.ts` | Matches that roll back have the checkpoints of ones that never did, also over a dig. Chromium has the hashes of Node |
| 4. Words | `physics3d.md`, `worlds.md` of the skill, a changeset | The examples compile, and the guide has both tables of costs |

Steps 1 and 2 are in the prototype, with 22 tests. For step 3 the rollback tests are there, and `browser.mjs` compares 20 matches between Chromium and Node. They had the same bytes and answers.

## Decisions for the maintainer

1. **`sculpt` in the first version?** Yes. Without it a game reads corners with `groundAt`, which has no answer beside a hole. Holes would then grow with each dig.
2. **At most 1,024 cells along a side?** Yes. Such ground does not fit the default packet anyway, and a limit can go up later but not down.
3. **One copy in a checkpoint and not two?** Yes, as an item of its own. It changes the format of every checkpoint. In another prototype, with one crate, 620 by 620 cells then joined at 1 MiB and 310 by 310 at 256 KiB. Meshes gain as much.
4. **Holes by corner and not by cell?** Yes. Jolt has only those, and they need no bytes. A hole is then at least two cells wide.

## Not taken

| Alternative | Why not |
| --- | --- |
| 16 bits between the lowest and the highest place | One deeper crater would move every other corner, and what rests on it |
| Heights in 32 bits | Twice the text. By calculation a player then joins with 311 by 311 cells |
| Differences between neighbours, with fewer bytes for small ones | 10% smaller on hills and 7% larger on rough ground. An author could not know what fits |
| A seed, or a name in place of the heights | A checkpoint would no longer be enough to go on from. After a release that changes the ground, old saves would not load |
| `undefined` for a hole | A wrong index into a picture also gives `undefined`, and would make a hole without a word |
| `width` and `depth`, as in [#939](https://github.com/lucasthevenet/arcadekit/pull/939) | They allow cells that are not square by mistake |
| The cut of Jolt | It breaks every page that uses `PlaneGeometry`, and saves nothing that could be measured |
| Fixed bodies only, as in #939 | A second rule beside that of a mesh, for no gain |

## How it was chosen

Three designs were made apart from each other, each with a prototype. All three took the field of Jolt at 16 bits in blocks of 2, a text of 16-bit numbers, holes by corner, the origin in the middle, and fixed and kinematic bodies. This one is the second, for its cut, its steps and `sculpt`. `null` for a hole and whole numbers for Jolt come from the third, and the cost of the fingerprint from the first. No independent judge compared them.

They disagreed about borders between grounds. That was measured again, and the answer is above.

## The prototype

[`prototype.patch`](prototype.patch) applies to 0e908d2. It leaves out `wasm/jolt.js`, so build that first. The scripts named here are in the patch.

```bash
git apply design/heightfield/prototype.patch && bash packages/jolt/native/build.sh && pnpm run build
```

Not tried: Firefox, Safari, a phone, a real WebRTC link, and two heightfields that touch each other. Jolt documents that two such surfaces never collide.
