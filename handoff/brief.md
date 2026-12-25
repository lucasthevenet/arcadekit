# Brief: implement `@arcadekit/gpu`

**Goal.** arcadekit gets its own WebGPU renderer, written directly on WebGPU (no vgpu), behind an API where a game only
says what there is, who looks and what it looks like. No fixed limits, no memory taken up front, fast by construction,
hard to get wrong. You own the whole implementation and its tests. The user has asked for this version as a draft PR.

## What is given and fixed

In `this repository` (branch `claude/magical-hopper-92r1r0`, do not commit, push or switch branches):

- `packages/gpu/src/types.ts` and `packages/gpu/src/Gpu.ts`: the public API. `Gpu.ts` has the final signatures and docs with
  `todo()` bodies. Replace the bodies. Do not change a signature or widen a type. If one cannot work, stop at that point,
  do the rest and say so in your report.
- `test/gpu.contract.ts`: type checks against it and must keep doing so.
- `packages/arcadekit/src/browser/Renderer.ts`: the contract of a renderer (`define`, `Device`, `pixelRatio`, `Unavailable`).
- `packages/vgpu/src/{device,shared,stopwatch}.ts`: how today's adapter shares a device between panels, reopens it after a loss and
  measures `gpuCost`. Same behaviour wanted here. Do not import from it, and leave the package alone.
- Proof that the design works, to be ported and cleaned up, not copied: `handoff/prototype/`
  `mini.js` (names to WGSL, rows, mesh blocks, culling, still and moving shadow maps, lamp cells), `bare.js` (the WebGPU
  under it), `page.js`, `night-same.js`, `moving.js` (how it was measured and compared). They are dense prototypes. The real thing
  is typed, readable and in the style of the other packages.

Other people work in `apps/docs`, all `README.md`, `.changeset`, `.github`, `packages/arcadekit`. Do not touch those.

## Modules, each piece of state with one owner

`kinds.ts` a table from kind to WGSL type, alignment, size and writer, plus the layout of a group of fields. `wgsl.ts` pieces, holes and
the program that collects what the holes need (structs, bindings, functions, and which line came from which place in the
author's file). `declare.ts` the bodies behind `given`, `list`, `thing`, `sum`, `paint`, `picture`. `shapes.ts` box, ball, square. `memory.ts` the only
place that makes buffers and images: a buffer that grows and shrinks, an array of images that grows. `meshes.ts` mesh
blocks, shared by all pictures of a device. `rows.ts` a list to rows. `cells.ts` which rows reach where, for `sum`. `eyes.ts`
targets, the sun's map, planes. `sets.ts` one thing in one eye: culling or sorting, orders, bundles. `frame.ts` one picture: data in,
one submit out. `glow.ts`. `device.ts` opening, sharing, loss, pipelines. `panel.ts` the canvas and `Renderer.Device`. Merge two if that
reads better.

## What must hold

1. **Nothing in advance.** An empty picture holds well under 1 MB beside its images. Buffers double when they are full and halve after
   about 60 pictures at a quarter. Mesh blocks: 256 KB first, then 4 MB or as large as one mesh, freed when empty. What outgrows
   `maxBufferSize` or the number of layers throws an error that names the list and the size. Ask the adapter for its own limits.
2. **Only what changed.** `from` runs when a thing is another object. A row goes up when its bytes differ. A mesh or image goes up
   when it is another object. An eye or paint is painted when something it reads has changed. If nothing has, nothing is
   submitted and the canvas keeps its picture (unless its size changed).
3. **Commands once.** Things are drawn from render bundles with indirect draws, recorded again only when a buffer or image in
   them was replaced. One compute pass culls everything, one command buffer per panel and frame. Every pipeline is made with
   `create*PipelineAsync` in `load`. Never a synchronous one while a game runs.
4. **Shadows.** An eye that is asked for `lit` is a depth-only map, with what has stood still for 30 pictures kept apart from what
   moves, combined before smoothing as in `mini.js` (`textureGatherCompare`). A sun's map follows `around` in whole texels. Using one eye both
   for `lit` and as an image makes `load` fail and say: declare two eyes. So do two eyes that read each other.
5. **See-through.** `"over"` sorts its rows far to near on the processor, per eye, only when rows or the eye changed. `"add"` and `"multiply"` need no
   order. All test against depth, write none, and are left out of shadow maps.
6. **Images.** Files and bitmaps, as linear light unless `numbers`, with smaller sizes made on the graphics card unless `pixels`. In a list,
   rows that give the same object share a layer, and another size is scaled to `size`. The array doubles when full.
7. **Color.** Everything is linear and premultiplied (`rgba16float`) until the last step, which puts it over `background` and encodes it for
   the canvas. `glow` adds soft light from what is brighter than 1 and brings the result down to what a screen can show. Without
   `glow`, what is above 1 is cut off.
8. **`null`** in a list is no rows, for an eye it sees nothing and `lit` is 1, for a mesh there is none.
9. **Errors.** A shader the browser refuses makes `load` fail with `Renderer.Unavailable({ backend: "gpu", cause })`, whose cause names the thing or
   paint, says what the browser says, and has the line of the author's file. So does a missing WebGPU, or a missing
   `indirect-first-instance`. What the device reports later goes to `onError`, including out of memory, and the game goes on.
10. **Lifetime.** Panels and loaded pictures of one builder share a device. It is destroyed when the last of them is gone. After a loss all
    of it comes back on a new device from the declarations and the data that the view gives, without the game noticing.
    Everything that a node holds goes when its key is no longer drawn, or its panel closes.
11. **Effect** for opening, loading, failing and lifetime. Plain code for everything that runs in a frame.
12. No `any`, no `as unknown as` beyond the one boundary where the public phantom types meet the runtime objects. `switch` over a union
    ends in a `never` check. Imports at the top of the file. Comments only for what the code cannot say, in the plain voice of the
    other packages. No dependency but `arcadekit` and `effect`. Aim for 2,000 lines or fewer.

## Tests, part of the job

Style: `@effect/vitest`, `test/surfaces.ts`, `test/browser/guard.ts`, as in `test/browser/vgpu.test.ts`. Behaviour, not internals.

- `test/gpu.test.ts` (node, no GPU): layout against WGSL's rules, packing, the mesh allocator, cells against brute force, names
  that would clash in WGSL.
- `test/browser/gpu.test.ts` (Chromium with software WebGPU): the picture against the same scene written by hand in raw WebGPU, pixel by
  pixel, for cubes with a shadow, and a control that must differ; growing from 0 to 20,000 rows and back, with memory given back
  and no synchronous pipeline; a still game submits nothing; the still and moving split gives the same picture as one map; 300
  lamps against a sum written out by hand; see-through rows in the right order from both sides; an image, a list of images with
  doubling, and holes in a shadow; glow is brighter around a bright thing and never above 1; null for each kind of thing; each error of
  point 9 with its text and line; a lost device; two panels on one device; everything destroyed at the end (count what is made and
  what is destroyed); `size: "fill"` through a resize; `gpuCost`.

Run them with `node_modules/.bin/vitest run --project unit test/gpu.test.ts` and `node_modules/.bin/vitest run --project browser test/browser/gpu.test.ts`
after `pnpm --filter @arcadekit/gpu run build`. Keep each test to a few seconds: small canvases, few pictures, because the graphics card
is software. Break a rule on purpose once for each important test, see it fail, and put it back.

## Done

Build, `node_modules/.bin/tsc -p tsconfig.test.json`, both test files green. Then measure script time for each frame against the prototype on
the world of `layers.js` (400 chunks, 5,000 critters), and say how it compares. If something is slower by more than a third, find out why.

Report in at most 500 words: what works, what does not or was not tested, where you left the brief and why, line counts, the
measurements, and anything in the public API that felt wrong to implement. No praise, no plans.
