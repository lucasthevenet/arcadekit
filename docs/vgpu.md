# Draw an arcadekit game with vgpu

`@arcadekit/vgpu` is a drawing package for [vgpu](https://vgpu.sh/). A tick still owns the world. A frame only reads it. One arcadekit frame submits one vgpu `frame`. `Driver` owns the repaint clock, so this package leaves `frameLoop` unused.

The rules live in one module and import `arcadekit` only. The picture lives in another. A server imports the rules. A page imports both and passes one vgpu entry.

## The rules

```ts
import { Component, Plugin, Query, System, Time, Transform3d } from "arcadekit";

export const Hull = Component.tag("game/Hull");

const Fly = System.tick("game/Fly", function* () {
  const { delta } = yield* Time;
  const ships = yield* Query.View(
    Query.all(Transform3d.Position).pipe(
      Query.with(Hull),
      Query.writes(Transform3d.Position)
    )
  );
  ships.each((position) => {
    position.z += 4 * delta;
  });
});

export const Rules = Plugin.make("game/Rules", { systems: [Fly] });
```

## The picture

`Copy.space` reads `Transform3d`. `Copy.flat` reads `Transform2d`. `Shade.mesh` is a prepared shader shipped with the package, so the first page has no `.wgsl` file. `color: true` is required with that shader, because the shader multiplies by the instance colour.

```ts
import { Copy, Draw, Shade } from "@arcadekit/vgpu";
import { Plugin, System } from "arcadekit";
import { box } from "vgpu/scene";

import { Hull, Rules } from "./rules";

const Hulls = Copy.space({
  name: "game/Hulls",
  mesh: box(),
  shader: Shade.mesh,
  capacity: 64,
  rotation: false,
  scale: false,
  color: true,
  with: [Hull],
});

const Aim = System.frame("game/Aim", function* () {
  yield* Draw.look({
    kind: "perspective",
    eye: [0, 8, 12],
    at: [0, 0, 0],
    up: [0, 1, 0],
    fovY: Math.PI / 4,
    near: 0.1,
    far: 200,
  });
});

export const Painting = Plugin.make("game/Painting", {
  plugins: [Rules, Draw.plugin({ copies: [Hulls] })],
  systems: [Aim],
});
```

`Draw.plugin` installs one frame system per copy, named by the copy, and `@arcadekit/vgpu/Draw.present` in `"postFrame"`. `Aim` runs in `"frame"`. `present` reads the lens after every `"frame"` system.

A flat copy defaults its mesh to a unit quad in the x-y plane, from -0.5 to 0.5. Pass `mesh` when the quad is wrong.

```ts
const Crates = Copy.flat({
  name: "game/Crates",
  shader: crateShader,
  capacity: 256,
  with: [Crate],
});
```

## The page

The page passes the vgpu module it imported. `vgpu`, `vgpu/node`, and `vgpu/mock` share one `init` signature. The package calls `init`, `surface`, `frame`, `clock`, `geometry`, `draw`, `effect`, `target`, and `uniforms` on that module, so the gpu never crosses an entry.

```ts
import { Draw } from "@arcadekit/vgpu";
import { App, Driver } from "arcadekit";
import { Browser } from "arcadekit/Browser";
import { Effect } from "effect";
import * as vgpu from "vgpu";

import { Painting } from "./draw";
import { Rules } from "./rules";

const canvas = document.querySelector("canvas");

if (!(canvas instanceof HTMLCanvasElement)) {
  throw new Error("The page has no canvas.");
}

Browser.runMain(
  Driver.run(App.define({ plugins: [Rules, Painting] }), { hz: 60 }).pipe(
    Effect.provide(Draw.layer({ runtime: vgpu, canvas }))
  ),
  { target: canvas }
);
```

A headless program imports `vgpu/node` and passes `size` instead of `canvas`. A mock test imports `vgpu/mock` the same way. The drawing module does not choose the entry.

## Modules

| Module  | Import                                       |
| ------- | -------------------------------------------- |
| `Draw`  | `@arcadekit/vgpu` and `@arcadekit/vgpu/Draw` |
| `Copy`  | `@arcadekit/vgpu/Copy`                       |
| `Grade` | `@arcadekit/vgpu/Grade`                      |
| `Shade` | `@arcadekit/vgpu/Shade`                      |

Peers are `arcadekit`, `effect`, `vgpu`, and `@vgpu/wgsl`. The package imports `composeMatrix` and `instances` from `vgpu/scene`, and `instanceGeometry` from `vgpu/scene/gpu`. Those calls see a gpu that `runtime.init` returned. vgpu treats that gpu as one it created.

## Copies

`space` requires `Transform3d.Position`. `flat` requires `Transform2d.Position`. `rotation` and `scale` default to false. A missing rotation is no rotation. A missing scale is 1. Set either flag to true and the query requires that component. `with` and `without` go to `Query.with` and `Query.without`. A tag filters entities and contributes no column.

`color: true` adds an instance attribute `rgb` as `float32x3`. After `Color.smooth`, a `Color.Srgb` value is converted to linear and a `Color.Linear` value is copied, including a channel above 1. The world is not written.

Each extra attribute is one scalar column. The format is `float32`, `sint32`, or `uint32`. The names `world0`, `world1`, `world2`, `world3`, `rgb`, and `frame` are reserved.

```ts
export interface Attribute {
	readonly name: string
	readonly format: "float32" | "sint32" | "uint32"
	readonly component: Component.Component
	readonly field: string
}

export interface CopyOptions {
	readonly name: string
	readonly mesh?: Mesh
	readonly shader: ShaderSource
	readonly capacity: number
	readonly rotation?: boolean
	readonly scale?: boolean
	readonly color?: boolean
	readonly blend?: boolean
	readonly snap?: number
	readonly with?: readonly Component.Component[]
	readonly without?: readonly Component.Component[]
	readonly attributes?: readonly Attribute[]
	/** A frame-stage effect. The copy is enrolled only when it returns true. */
	readonly when?: Effect.Effect<boolean>
}

export interface Copy {
	readonly name: string
	readonly place: "space" | "flat"
	readonly capacity: number
}

export const space: (options: CopyOptions & { readonly mesh: Mesh }) => Copy
export const flat: (options: CopyOptions) => Copy
```

`mesh` is required for `space` and optional for `flat`. `Mesh` is the device-agnostic value `box()` returns. The package calls `runtime.geometry(gpu, mesh)` once while the plugin layer builds.

`blend` defaults to true. The upload then uses the column helpers on `Transform3d.smooth` or `Transform2d.smooth`, and on `Color.smooth` when colour is on. Those helpers allocate nothing per entity. They skip a blend when `Teleports.count` changed since the previous frame. `snap` is the distance those readers already take. `blend: false` reads the current columns and ignores `Teleports`.

`when` is checked by the copy's frame system. A false result enrolls nothing. Omit it and the copy is enrolled every frame.

`capacity` is a non-negative integer. It fixes the vgpu instance buffer for the life of the app. A larger population is a new `Copy`, a new collection, a new `instanceGeometry`, and a new draw. `present` fails with `Full` before any upload when the match count exceeds `capacity`.

The instance record is a 64-byte world matrix, shader inputs `world0` through `world3`, then `rgb` when colour is on, then the attributes in order. `composeMatrix` writes the matrix. An all-zero `Transform3d.Rotation` is sent as quaternion `[0, 0, 0, 1]`, because arcadekit stores those zeros as no rotation and `composeMatrix` rejects a zero-length quaternion with `VGPU-SCENE-VALUE`. A 2D angle becomes a quaternion about Z. Translation is written at elements 12, 13, and 14.

The vertex shader declares every input, including ones it does not read. Recipe meshes pin `position` at location 0, `normal` at location 1, and `uv` at location 2 when the mesh has it. The world columns start at location 3.

`space`, `flat`, and `grade` throw `Error` while the drawing module loads when the definition is wrong. That covers a shader whose `version` is not 2, `Shade.mesh` without `color: true`, a `capacity` that is not an integer of 0 or more, a repeated name, a missing `mesh` on `space`, or an attribute that is reserved, duplicated, or not a scalar field.

## Grades and the built-in shader

A grade is one fullscreen shader. Copies draw first. Each grade samples the previous image. The last pass draws to the screen. A vgpu surface cannot be sampled, so any grade means the copies draw into an offscreen target.

```ts
export interface Grade {
	readonly name: string
	readonly shader: ShaderSource
}

export const grade: (name: string, shader: ShaderSource) => Grade
export const mesh: ShaderSource
```

`Shade.mesh` declares this uniform. A custom copy shader declares the same variable when it needs the camera. The package sets it by that name. Group and binding belong to the shader. `Shade.mesh` uses group 0 and binding 0.

```wgsl
struct Frame {
	view: mat4x4f,
	projection: mat4x4f,
	viewProjection: mat4x4f,
	time: f32,
	delta: f32,
	alpha: f32,
}

@group(0) @binding(0) var<uniform> frame: Frame;
```

`time`, `delta`, and `alpha` are arcadekit `Frame` values. A grade that samples the previous image declares a texture named `source`. The package sets that binding to the previous target.

`Draw.encode` replaces the pass list for the current frame. Copies are still uploaded. The callback is synchronous and runs inside the one vgpu `frame`. A thenable return is rejected by vgpu.

```ts
export const encode: (
	body: (frame: GpuFrame) => void,
) => Effect.Effect<void, never, Device | Frame>
```

## The device and the lens

`Device` has no default. A page that forgets `Draw.layer` does not compile. The no-gpu path is `Draw.makeRecorder`, which still walks the world.

```ts
export interface Runtime {
	readonly init: typeof import("vgpu").init
	readonly surface: typeof import("vgpu").surface
	readonly frame: typeof import("vgpu").frame
	readonly clock: typeof import("vgpu").clock
	readonly geometry: typeof import("vgpu").geometry
	readonly draw: typeof import("vgpu").draw
	readonly effect: typeof import("vgpu").effect
	readonly target: typeof import("vgpu").target
	readonly uniforms: typeof import("vgpu").uniforms
}

export type Lens =
	| {
			readonly kind: "perspective"
			readonly eye: readonly [number, number, number]
			readonly at: readonly [number, number, number]
			readonly up: readonly [number, number, number]
			readonly fovY: number
			readonly near: number
			readonly far: number
	  }
	| {
			readonly kind: "ortho"
			readonly eye: readonly [number, number, number]
			readonly at: readonly [number, number, number]
			readonly up: readonly [number, number, number]
			readonly height: number
			readonly near: number
			readonly far: number
	  }

export interface LayerOptions {
	readonly runtime: Runtime
	readonly canvas?: HTMLCanvasElement | OffscreenCanvas
	readonly size?: readonly [number, number]
	readonly depth?: boolean
	readonly msaa?: true | 4
	readonly dpr?: number | readonly [number, number]
	readonly clear?: readonly [number, number, number, number]
	readonly initOptions?: InitOptions
}

export const layer: (
	options: LayerOptions,
) => Layer.Layer<Device, OpenFailed>

export const look: (
	lens: Lens,
) => Effect.Effect<void, never, Device | Frame>

export const plugin: (options: {
	readonly copies?: readonly Copy[]
	readonly grades?: readonly Grade[]
}) => Plugin.Any

export const makeRecorder: () => Recorder
```

Pass `canvas` or `size`, not both. `canvas` calls `runtime.surface`. `size` calls `runtime.target` at that pixel size, for `vgpu/node` and `vgpu/mock`. One live surface per canvas.

`depth` defaults to true, which is vgpu's `depth24plus`. `msaa` is omitted unless the page sets `true` or `4`. Format, depth, and sample count are fixed when the surface is constructed. `clear` defaults to `[0, 0, 0, 1]`. `dpr` is passed through. Leave `autoResize` unset on a canvas.

`layer` acquires the gpu with `Effect.acquireRelease`. Release awaits `gpu.settled()`, which never rejects, then calls `gpu.dispose()`. `init` is the only await. `present` does not await.

`plugin` installs the copy systems and `present`. Its layer requires `Device` and fails `App.make` with `ShaderRejected`. It provides no service a game imports. The meshes stay in that layer. `present` can fail with `Failure`.

`look` and the copy systems require `Device`. `Device` is outside `System.TickServices`, so a tick, a handler, a setup, or an input system that yields them does not compile. `look` also requires `Frame`.

`fovY` is radians. vgpu's lens field of view is degrees, so the package converts at the call. The view is right-handed, with +Y up, and the camera looks along its local -Z. For `ortho`, `height` is the full vertical extent in world units. The width is `height` times the pixel width divided by the pixel height, and the bounds are centered on the view.

`present` fails with `NoLens` when `look` has not run since the previous present. The lens is not kept. A frame that forgot `Aim` fails instead of drawing the previous aim.

`onResize` stores `width`, `height`, and `dpr`, and resizes an offscreen target when one exists. It does not call `frame`, and it does not resize the surface. Those calls throw `VGPU-FRAME-REENTRANT` and `VGPU-SURFACE-RESIZE-REENTRANT`.

## Who owns state

| State | Owner | Lifetime |
| --- | --- | --- |
| Gpu from `runtime.init` | `Draw.layer` | Until that layer releases |
| Canvas element | The page | While the page keeps it |
| Surface or offscreen target | `Draw.layer` | Until `gpu.dispose` |
| Pixel size and `dpr` | Copied onto the device in `onResize` | Until the next resize |
| Lens and the enroll list | The device, cleared by `present` | One frame |
| Copy and grade values | The drawing module | The process |
| Geometry, instance collection, bridge, draw, uniforms, scratch arrays | The drawing plugin's layer | Until the app closes |
| Smoothed transforms and colours | Arcadekit's smooth store | The app, outside the world |
| Recorded submissions | The recorder | The test |
| Positions, rotations, scales, colours, tags | The world | The simulation |

Only the last row is in the world hash, the log, or a save. `Save.load` restores the world and leaves the plugin layer in place, so the gpu meshes stay and the next frame uploads the loaded columns. An app made from a save builds the layer again and does not run `setup`. A server imports `Rules` and omits `Painting`.

Scratch arrays are sized to `capacity` and reused. The upload writes `composeMatrix` into that storage.

## One submit

`Driver.Display.request` is the only clock.

1. The driver runs the ticks that are due. This package has no tick system.
2. `"preFrame"` runs. This package adds no system there.
3. `"frame"` runs. Each copy system enrolls itself when `when` passes. `Aim` calls `Draw.look`. `Draw.encode` may replace the pass list.
4. `"postFrame"` runs `present`. `look` and `encode` throw once it has run. A `postFrame` system on a plugin that depends on `Draw.plugin` runs after `present`, so it cannot set the lens for that frame.
5. `present` fails with `NoLens` when no lens was set. It returns without calling `frame` when the pixel width or height is 0. The previous image stays. The recorder still appends that submission, with no copies.
6. It walks each enrolled copy with `Query.View` and `eachChunk`, blends, and writes matrices into the scratch array. A count above `capacity` fails with `Full` and uploads nothing.
7. On a live device it calls `clock(gpu).advance(Frame.delta)` once, so vgpu's clock follows the driver rather than the wall. It then `publish()`es each copy and calls `runtime.frame` with one synchronous callback.
8. With no grades and no `encode`, one pass draws every copy into the screen target. With grades, copies draw into the offscreen target, each grade but the last draws into its own target, and the last grade draws into the screen. The copy pass clears colour and depth.
9. The callback submits once. A throw becomes `Rejected` and cancels that submit.

A lost device fails the next `present` with `Lost`. The package does not call `init` again. `init` returns a promise, and the vgpu callback must stay synchronous. The page opens a new `Draw.layer`.

## What the simulation may import

A simulation module may import `arcadekit` and other simulation modules. It imports nothing from `@arcadekit/vgpu`, `vgpu`, `vgpu/node`, `vgpu/mock`, `vgpu/scene`, or `@vgpu/wgsl`.

The drawing module may import this package, `vgpu/scene` for a mesh descriptor, and `@vgpu/wgsl` for a shader artifact. It does not call `init`, `surface`, `frame`, or `frameLoop`.

The page imports one of `vgpu`, `vgpu/node`, or `vgpu/mock`, and passes that namespace as `runtime`.

## Errors

Present and layer failures are `Data.TaggedError` classes. A vgpu `code` is a field. Callers do not catch vgpu's error class. A bad copy or grade throws `Error` at load time, the same way `Color.hex` does.

```ts
export class OpenFailed extends Data.TaggedError("DrawOpenFailed")<{
  readonly code: string;
  readonly cause: unknown;
}> {}
export class ShaderRejected extends Data.TaggedError("DrawShaderRejected")<{
  readonly name: string;
  readonly code: string;
  readonly message: string;
}> {}
export class Lost extends Data.TaggedError("DrawLost")<{
  readonly reason: string;
}> {}
export class Full extends Data.TaggedError("DrawFull")<{
  readonly name: string;
  readonly capacity: number;
  readonly count: number;
}> {}
export class NoLens extends Data.TaggedError("DrawNoLens")<{}> {}
export class Rejected extends Data.TaggedError("DrawRejected")<{
  readonly code: string;
  readonly message: string;
}> {}
export type Failure = Lost | Full | NoLens | Rejected;
```

`OpenFailed` covers a failed `init`, including `VGPU-RING1-UNSUPPORTED` and `VGPU-FEATURE-UNSUPPORTED`, and a surface throw such as `VGPU-SURFACE-DUPLICATE` or `VGPU-SURFACE-CONTEXT`. `ShaderRejected` fails `App.make` when vgpu rejects a shader or a geometry layout, including `VGPU-SHADER-SOURCE-UNPREPARED`, `VGPU-MESH-ATTRIBUTE-UNMATCHED`, and `VGPU-MESH-FORMAT-MISMATCH`. `Lost` is a fulfilled `gpu.lost` or `VGPU-DEVICE-LOST`. `Rejected` is any other throw during submit, including `VGPU-CAMERA-VALUE` and `VGPU-SCENE-VALUE`.

## Tests

`makeRecorder` provides `Device` and does not import a vgpu entry. `present` still walks the world and appends one `Submission`. `verifyFrames` makes a world write die with `App.FrameChangedWorld`.

```ts
export interface Drawn {
  readonly name: string;
  readonly count: number;
  readonly worlds: Float32Array;
}

export interface Submission {
  readonly frame: {
    readonly alpha: number;
    readonly delta: number;
    readonly count: number;
    readonly time: number;
  };
  readonly lens: Lens;
  readonly size: {
    readonly width: number;
    readonly height: number;
    readonly dpr: number;
  };
  readonly copies: readonly Drawn[];
  readonly grades: readonly string[];
}

export interface Recorder {
  readonly layer: Layer.Layer<Device>;
  readonly frames: readonly Submission[];
}
```

```ts
const recorded = Draw.makeRecorder();
const game =
  yield *
  Test.make(App.define({ plugins: [Rules, Painting] }), {
    verifyFrames: true,
  }).pipe(Effect.provide(recorded.layer), Seed.withSeed(1));
yield * game.step();

const rules =
  yield * Test.make(App.define({ plugins: [Rules] })).pipe(Seed.withSeed(1));
yield * rules.step();
```

`(yield* game.app.read(World)).hash()` equals the rules-only hash. `recorded.frames` has one entry. `worlds` is the column-major matrices `composeMatrix` would write after smoothing. The rules test does not import this package.

With `vgpu/mock`, the same plugins use `Draw.layer({ runtime: vgpu, size: [128, 128], dpr: 1 })`. `step` succeeds when that runtime accepts `init`, `target`, and `frame`. The hash still matches. Spawn one match past `capacity` and expect `Full`. Omit `Aim` and expect `NoLens`.

## Decisions

The page passes `runtime` so one package can call the entry that created the gpu. A mode string on a browser entry would still have to import the other runtimes, or the page would import them anyway.

Each copy is a frame system the plugin installs. A draw list that is not a system would ignore `when` and the frame stage's order. The plugin layer creates the gpu meshes. `App.make` from a save builds that layer and does not run `setup`. `Save.load` into a running app leaves the layer in place.

The lens is set every frame. Keeping the previous lens would hide an `Aim` system that did not run. A camera component would enter the world hash and the save.

Capacity overflow fails the frame. vgpu does not resize an instance buffer. Drawing the first `capacity` matches would drop entities with no error.

Device loss fails the run. A second `init` during `present` would await inside a synchronous vgpu callback.

`makeRecorder` is the run with no gpu. Omitting `Painting` checks the rules, and it does not check where an entity was drawn. The recorder stores matrices. A live device does not keep every submission.

There is no scene graph and no material type. vgpu's instance path is one vertex buffer sized to `capacity`, filled from columns, drawn with `{ instances: count }`.
