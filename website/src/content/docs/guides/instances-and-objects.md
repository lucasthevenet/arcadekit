---
title: "Instances and objects"
description: "@arcadekit/three draws a kind of entity with a handle and a preset: Three.instances fills a batch, one mesh, with a crowd, and Three.objects places one Object3D per entity, claimed from a pool."
---

[`@arcadekit/three`](drawing-with-three.md) draws each kind of entity with a handle, which holds what it is drawn with, and a preset, a frame-stage system that fills the handle. **`Three.instances`** draws every entity of a kind as an instance of a **`Three.batch`**, one mesh, for crowds. **`Three.objects`** places one `Object3D` per entity, claimed from a **`Three.pool`**, for the few entities that are more than a copy of one mesh.

Both presets decide what to draw from the components an entity has, and where to draw it from the [`Transform3d` or `Transform2d`](drawing-with-three.md#place-rotate-and-scale-an-entity) that the kind names. The rules say what an entity is, never how it looks. What else a game draws, its own frame systems draw into a batch or a pool, as [below](#draw-what-the-presets-dont).

## Draw a crowd as instances

```ts title="look.ts"
import { Three } from "@arcadekit/three";
import { Color, Component, Field, Transform3d } from "arcadekit";
import { IcosahedronGeometry, MeshStandardMaterial } from "three";

const Rock = Component.tag("game/Rock", { requires: [Transform3d.Position] });
const Lit = Component.tag("game/Lit");
const Hidden = Component.tag("game/Hidden");

const geometry = new IcosahedronGeometry(1);

const Rocks = Three.batch("game/Rocks", {
  geometry,
  material: new MeshStandardMaterial({ color: "#8a8f98" }),
  capacity: 4096,
  prepare: (mesh) => {
    mesh.castShadow = true;
  },
});

const DrawRocks = Three.instances(Rocks, {
  of: [Rock, Lit], // or a single component: Rock
  transform: Transform3d, // or Transform2d, for a flat game
  without: [Hidden],
});
```

`Three.batch` holds the look, a geometry and a material, in one `InstancedMesh`. `Three.instances` draws every entity of a kind as an instance of it, and its system is named after the batch, unless its `name` says otherwise. An entity belongs to the kind while it has every component in `of`, none in `without`, and the `Position` of the kind's `transform`.

- A component in `of` is that `Position` or [requires](components.md#require-other-components) it, so that every entity spawned with it has one. Otherwise the kind doesn't compile, and the error says why. Neither does one whose `of` is typed as a plain `Component.Component`, whose requirements the compiler can't read.
- `transform` names the transform whose components place the kind's entities: `Transform3d`, or `Transform2d` for entities drawn in the x-y plane, or one the game defines with `Transform3d.define` or `Transform2d.define`, of the [precision it picks](transforms.md#pick-a-transforms-precision). It has no default, so a kind that leaves it out doesn't compile. A kind reads nothing of any other transform. An entity with two positions is drawn by a kind of each, from that kind's own position.
- A function that makes kinds takes `of` as a type parameter and `transform` as [`Three.TransformOf`](/reference/three/Three#transformof) of it, `<const O extends Three.KindOptions["of"]>(of: O, transform: Three.TransformOf<O>)`, so a kind it makes is checked like one written out. With `of` and `transform` typed as two unions, it doesn't compile. Neither does one that sets `transform` itself, such as `transform: Transform3d`, so it has to take `transform` as `Three.TransformOf<O>` too.
- Each frame, the system reads the columns raw and writes one matrix per entity into the mesh's instance buffer. It creates no object, matrix, or vector per entity, and allocates nothing per entity per frame. Ten thousand moving objects cost 0.1 to 0.4 ms of a frame, not counting Three.js's own drawing. See [drawing performance](drawing-performance.md).
- The batch's buffer has room for `capacity` instances, 256 by default, and doubles when it fills up. The system allocates only then.
- The batch creates the mesh on the first frame, names it after itself, and adds it to the scene. The mesh isn't frustum-culled, because its instances can be anywhere. `prepare` receives the mesh once, to change that setting or any other. Instances are drawn in no particular order.
- Entities are drawn where the last tick left them or, with `smooth: true`, [interpolated between their last two positions](between-two-ticks.md).
- A geometry and a material passed this way exist when the system is made. A level's geometry and material are [built from its assets](textures-and-models.md) while its bundle is loaded.

When the app is closed, the mesh is removed from the scene and disposed of. So are its geometry and material, once no other system draws with them, so you can share them between kinds.

## Colour each instance

```ts title="look.ts"
// Every rock is drawn in the colour its entity has.
const Painted = Three.batch("game/Painted", {
  geometry,
  material: new MeshStandardMaterial({ color: "#ffffff" }),
  color: true,
});

const DrawPainted = Three.instances(Painted, {
  of: Rock,
  transform: Transform3d,
  color: Color.Rgb,
});
```

`color: Color.Rgb` gives each instance the colour its entity has, from arcadekit's colour component, [`Color.Rgb`](/reference/arcadekit/Color#rgb). Like `Transform3d`, it belongs to arcadekit and not to this package, because an entity's colour, such as its team's or how damaged it is, is part of your game. The rules write it as they write a position: `commands.spawn(Rock, Transform3d.Position, Color.Rgb.of({ r: 1, g: 0.5, b: 0, space: Color.Srgb }))`. A component of your game's own doesn't compile as `color`, whatever its fields. The batch has a colour for each instance with `color: true`, or the preset's first frame fails with an error that says so.

A colour's `space` says how its numbers are drawn, [`Color.Srgb`](/reference/arcadekit/Color#srgb) or [`Color.Linear`](/reference/arcadekit/Color#linear). Each entity's colour is drawn in its own space, so entities of one kind can have either.

- An entity without the colour is drawn in the material's own colour, as if its colour were white. Giving some entities a colour changes how those look, and hides none.
- The system multiplies the material's colour by the instance's, so a white material is drawn in exactly the instance's colour. The colour is white when added bare.
- A colour in `Color.Srgb` is written as a hex code writes it, each number from 0 to 1. `#ff6188` is an `r` of `0xff / 255`, a `g` of `0x61 / 255`, and a `b` of `0x88 / 255`, which `Color.Rgb.of(Color.hex(0xff6188))` writes. Renderers work in linear colour, so the system converts each number. It converts a hex code's byte exactly, and any other number to within a sixteenth of a byte.
- A number below 0 in `Color.Srgb` is drawn as 0, and one over 1 as 1, as CSS clamps an sRGB colour. A byte that wasn't divided by 255 is drawn as 1.
- NaN or an infinity in `Color.Srgb`, such as a division by zero leaves, isn't a colour. `Three.instances` fails the frame with an error that names the entity and its three numbers.
- A colour in `Color.Linear` is the renderer's own numbers, which Three.js's `new Color("#ff6188")` holds as its `r`, `g`, and `b`. The system passes them through unchanged, whatever they are. A number over 1 is brighter than white, which a renderer with bloom can show.
- A colour costs about 9 ns more per entity in `Color.Srgb`, mostly the conversion, and 5 ns more in `Color.Linear`. It allocates nothing.
- With `smooth: true`, a colour is interpolated between two ticks like a position. `snap` doesn't apply to it, so no colour change is too large to interpolate. The system interpolates in your game's numbers and then converts them by the space the colour has at the later tick, so halfway between two hex codes is the hex code halfway between them.

## Keep one object per entity

```ts title="look.ts"
import { BoxGeometry, Mesh } from "three";

const Ship = Component.tag("game/Ship", { requires: [Transform3d.Position] });

const hull = new BoxGeometry(1, 1, 3);
const paint = new MeshStandardMaterial({ color: "#d0d4dc" });

const Ships = Three.pool("game/Ships", {
  make: (entity) => new Mesh(hull, paint),
  free: (ship) => ship.clear(),
});

const PlaceShips = Three.objects(Ships, { of: Ship, transform: Transform3d });
```

`Three.pool` keeps one `Object3D` per entity, such as a model with parts, a light, or something that carries the camera, while a system claims it each frame. `Three.objects` claims one for every entity of a kind, and places it. Like `Three.instances`, it accepts `of`, `transform`, `without`, `smooth`, `snap` and `name`.

- The pool calls `make` on the first frame an entity belongs to the kind, and adds its object to the scene. On the frame the entity no longer belongs or is despawned, no system claims the object, and the pool removes it and passes it to `free`. Anything left when the app is closed is freed then.
- Each frame, every object receives its entity's `Position`, and its `Rotation` and `Scale` if the entity has them. A rotation of any length is applied as a unit quaternion. An entity that loses one is drawn as if it never had it.
- Set everything else about an object, its colour included, in `make` or in a frame system of your own. An object's colour is its material's.
- For a kind of a flat transform, `Transform2d` or one of `Transform2d.define`, an object gets x and y, its rotation about the z axis, and its scale along x and y. Its z position, its tilt, and its scale along z stay as `make` left them.
- Objects aren't nested in the scene. An entity's position is its position in the scene, not relative to a parent. Attach child objects to an object in `make`.
- An entity that reuses a despawned entity's slot gets its own object.
- None of this is stored in the world. A game loaded from a save, or an app that starts with entities, creates its objects on the first frame.
- The system finds new and removed entities by visiting every entity of the kind each frame, as it does anyway to place them. It watches no component for changes, so it adds nothing to the cost of a tick.

The pool disposes of the geometries and materials of what `make` creates when the app is closed or the bundle they were made from is released, once no other system draws with them. Use `free` to dispose of what one entity's object alone uses as soon as the entity goes, such as a material made for it. Use it also for anything else that `make` created, such as a texture.

A batch or a pool built from a level's assets, such as a model, names the bundle it comes `from`. See [textures and models](textures-and-models.md).

## Draw what the presets don't

`Three.instances` and `Three.objects` draw an entity where its transform puts it, and nothing more. What else a game draws, its own frame systems draw into a batch or a pool, beside a preset or with none. A system yields the handle, and is then an ordinary frame system: it reads the whole frame, `Frame`, any query, [`Transform3d.smooth`](between-two-ticks.md) and `Smooth.of`, and writes what it likes into the batch or the objects.

### Fill a batch

Each enemy faces the hero, bobs as it walks, and flashes white when it is hit. An elite wears a crown, a second batch filled from the same loop:

```ts title="enemies.ts"
import { Three } from "@arcadekit/three";
import { Component, Field, Frame, Query, System, Transform3d } from "arcadekit";
import { entityIndex } from "arcadekit/Ecs";
import {
  BoxGeometry,
  ConeGeometry,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "three";

export const Enemy = Component.tag("game/Enemy", {
  requires: [Transform3d.Position],
});
export const Elite = Component.tag("game/Elite");
/** Seconds left of the white flash after a hit. */
export const Hit = Component.define("game/Hit", { left: Field.f32 });
export const Hero = Component.tag("game/Hero", {
  requires: [Transform3d.Position],
});

/** A material that each instance's `flash`, from 0 to 1, turns white. */
const flashing = (color: string) => {
  const material = new MeshStandardMaterial({ color });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float flash;\nvarying float vFlash;"
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvFlash = flash;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vFlash;")
      .replace(
        "#include <dithering_fragment>",
        "#include <dithering_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0), vFlash);"
      );
  };
  return material;
};

const Enemies = Three.batch("game/Enemies", {
  geometry: new BoxGeometry(1, 2, 1),
  material: flashing("#c0392b"),
  attributes: { flash: 1 },
});
const Crowns = Three.batch("game/Crowns", {
  geometry: new ConeGeometry(0.4, 0.5, 5),
  material: new MeshStandardMaterial({ color: "#ffd27a" }),
});

/** What the system works out each matrix with: each app's own. */
const Scratch = System.local(() => ({
  matrix: new Matrix4(),
  at: new Vector3(),
  turn: new Quaternion(),
  size: new Vector3(1, 1, 1),
  up: new Vector3(0, 1, 0),
}));
const HeroAt = Query.all(Transform3d.Position).pipe(Query.with(Hero));
const Horde = Query.all(
  Transform3d.Position,
  Query.maybe(Hit),
  Query.maybe(Elite)
).pipe(Query.with(Enemy));

export const DrawEnemies = System.frame("game/DrawEnemies", function* () {
  const enemies = yield* Enemies;
  const crowns = yield* Crowns;
  const { time } = yield* Frame;
  const smooth = yield* Transform3d.smooth;
  const { at, matrix, size, turn, up } = yield* System.Kept(Scratch);
  // Where the hero is drawn this frame, which every enemy faces.
  const hero = { x: 0, z: 0 };
  (yield* Query.View(HeroAt)).each((position, entity) => {
    const drawn = smooth.position(entity, position);
    hero.x = drawn.x;
    hero.z = drawn.z;
  });
  (yield* Query.View(Horde)).eachChunk(
    (start, end, position, hit, elite, entities) => {
      const { x, y, z } = smooth.positions(start, end, position, entities);
      const offset = enemies.add(start, end);
      // A run of elites has as many crowns.
      const crowned = elite === undefined ? 0 : crowns.add(start, end);
      for (let i = start; i < end; i++) {
        // Each bobs as it walks, out of step with the others.
        const bob =
          0.1 * Math.abs(Math.sin(time * 6 + entityIndex(entities[i]!)));
        at.set(x[i]!, y[i]! + bob, z[i]!);
        turn.setFromAxisAngle(up, Math.atan2(hero.x - x[i]!, hero.z - z[i]!));
        matrix
          .compose(at, turn, size)
          .toArray(enemies.matrices, (offset + i) * 16);
        // White for an eighth of a second after a hit, then fading.
        enemies.attributes.flash[offset + i] =
          hit === undefined ? 0 : Math.min(1, hit.left[i]! * 8);
        if (elite !== undefined) {
          at.y += 1.3;
          turn.setFromAxisAngle(up, time * 1.4);
          matrix
            .compose(at, turn, size)
            .toArray(crowns.matrices, (crowned + i) * 16);
        }
      }
    }
  );
});
```

- `add(start, end)` makes room for a run of rows and returns the offset: row `i` is instance `offset + i`. Read `matrices`, `colors` and `attributes` after it, since a batch that runs out of room doubles it into new arrays. It allocates nothing until then.
- The first `add` of a frame starts the batch over, and each one after adds to it, so several systems can fill one batch, in one draw call. A batch that nothing adds to in a frame draws nothing, such as one whose system `System.runIf` turns off.
- `attributes: { flash: 1 }` gives each instance a number of its own, which the material's shader reads as `attribute float flash`. Each attribute has from 1 to 4 numbers per instance. The batch draws with a geometry of its own that holds the look's parts, so they cost nothing more on the GPU and the look's geometry stays as it was.
- `color: true` gives each instance a colour, three numbers in `colors`, which multiply the material's colour. They are the renderer's linear numbers, as a Three.js `Color` holds them.
- The objects a system works its numbers out with are kept in a `System.local`, so each app has its own and none is made per entity.

### Draw what is no entity

Sparks fly for a moment and are gone. They are the app's, kept in a frame system's own arrays, so the game neither hashes nor saves them:

```ts title="sparks.ts"
import { Three } from "@arcadekit/three";
import { Frame, Query, System, Transform3d } from "arcadekit";
import {
  AdditiveBlending,
  Color,
  Matrix4,
  MeshBasicMaterial,
  OctahedronGeometry,
} from "three";

import { Hit } from "./enemies.ts";

const MAX = 512;
/** How long a spark flies, in seconds. */
const LIFE = 0.4;

const Sparks = Three.batch("game/Sparks", {
  geometry: new OctahedronGeometry(0.08),
  // Added to what is behind it, so a spark that fades to black is gone.
  material: new MeshBasicMaterial({
    blending: AdditiveBlending,
    depthWrite: false,
  }),
  color: true,
  capacity: MAX,
});

/** The sparks in flight, the first `count` of each array. */
const Flying = System.local(() => {
  const fields = Array.from({ length: 7 }, () => new Float32Array(MAX));
  const [x, y, z, vx, vy, vz, age] = fields as [
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
    Float32Array,
  ];
  return {
    count: 0,
    fields,
    x,
    y,
    z,
    vx,
    vy,
    vz,
    age,
    matrix: new Matrix4(),
    hot: new Color("#ffd27a"),
    tint: new Color(),
  };
});
const Struck = Query.all(Transform3d.Position, Hit);

export const DrawSparks = System.frame("game/DrawSparks", function* () {
  const out = yield* Sparks;
  const flying = yield* System.Kept(Flying);
  const { x, y, z, vx, vy, vz, age } = flying;
  const { delta } = yield* Frame;
  // An enemy that was just hit throws a spark now and then.
  (yield* Query.View(Struck)).eachChunk((start, end, position, hit) => {
    for (let i = start; i < end; i++) {
      if (
        hit.left[i]! > 0 &&
        flying.count < MAX &&
        Math.random() < delta * 30
      ) {
        const k = flying.count++;
        x[k] = position.x[i]!;
        y[k] = position.y[i]! + 1;
        z[k] = position.z[i]!;
        vx[k] = Math.random() * 4 - 2;
        vy[k] = 3;
        vz[k] = Math.random() * 4 - 2;
        age[k] = 0;
      }
    }
  });
  // Each flies and falls. A spent one takes the last one's place.
  for (let k = flying.count - 1; k >= 0; k--) {
    age[k] = age[k]! + delta;
    if (age[k]! >= LIFE) {
      const last = --flying.count;
      for (const field of flying.fields) {
        field[k] = field[last]!;
      }
      continue;
    }
    vy[k] = vy[k]! - 9.8 * delta;
    x[k] = x[k]! + vx[k]! * delta;
    y[k] = y[k]! + vy[k]! * delta;
    z[k] = z[k]! + vz[k]! * delta;
  }
  const offset = out.add(0, flying.count);
  for (let k = 0; k < flying.count; k++) {
    flying.matrix
      .makeTranslation(x[k]!, y[k]!, z[k]!)
      .toArray(out.matrices, (offset + k) * 16);
    // From gold to black as it ages.
    flying.tint
      .copy(flying.hot)
      .multiplyScalar(1 - age[k]! / LIFE)
      .toArray(out.colors, (offset + k) * 3);
  }
});
```

Rows of the game's own arrays are `add(0, count)`. The game could keep the sparks as entities instead, and draw them as the enemies are drawn.

### Claim objects from a pool

A pool makes an entity's object the first frame a system claims it, and keeps it while one claims it each frame. This system places each hero's rig and leans it by a component of the game's own, blended between two ticks as the rig is placed:

```ts title="heroes.ts"
import { Three } from "@arcadekit/three";
import {
  Component,
  Field,
  Query,
  Smooth,
  System,
  Transform3d,
} from "arcadekit";
import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from "three";

const Hero = Component.tag("game/Hero", { requires: [Transform3d.Position] });
const Lean = Component.define("game/Lean", { angle: Field.f32 });

/** A body on a spine, which leans. */
class Rig extends Group {
  readonly spine = new Group();
  constructor() {
    super();
    this.spine.add(
      new Mesh(new BoxGeometry(0.6, 1.6, 0.4), new MeshStandardMaterial())
    );
    this.add(this.spine);
  }
}

const Rigs = Three.pool("game/Rigs", { make: () => new Rig() });
const SmoothLean = Smooth.of(Lean, { angle: "arc" });
const Leaning = Query.all(Transform3d.Position, Lean).pipe(Query.with(Hero));

export const DrawHeroes = System.frame("game/DrawHeroes", function* () {
  const rigs = yield* Rigs;
  const smooth = yield* Transform3d.smooth;
  const lean = yield* SmoothLean;
  (yield* Query.View(Leaning)).eachChunk(
    (start, end, position, leaning, entities) => {
      const objects = rigs.claim(start, end, entities);
      const { x, y, z } = smooth.positions(start, end, position, entities);
      const { angle } = lean.values(start, end, leaning, entities);
      for (let i = start; i < end; i++) {
        objects[i]!.position.set(x[i]!, y[i]!, z[i]!);
        objects[i]!.spine.rotation.z = angle[i]!;
      }
    }
  );
});
```

- `claim(start, end, entities)` returns the objects of a run of rows, as `objects[i]` for row `i`. The array is reused by the next `claim`, so keep an object, not the array.
- An object no system claimed in a frame is removed from the scene and passed to the pool's `free`, as when its entity is despawned or no longer matches the system's query.
- `of(entity)` finds an entity's object, for a system listed after the one that claims it.
- `Smooth.of(...).values` blends a run of a component's rows, and allocates nothing per entity.

A system that yields a batch or a pool built `from` a bundle gets `undefined` while the bundle isn't loaded. Each app has its own mesh and objects, released when it closes. See [`Three.batch`](/reference/three/Batch#batch) and [`Three.pool`](/reference/three/Pool#pool) in the API reference.

## Dispose of what your game made

```ts title="sky.ts"
import { Three } from "@arcadekit/three";
import { Plugin } from "arcadekit";
import { Effect, Layer } from "effect";
import { DataTexture, Mesh, MeshBasicMaterial, SphereGeometry } from "three";

const Sky = Plugin.make("game/Sky", {
  plugins: [Three.plugin],
  layer: Layer.effectDiscard(
    Effect.acquireRelease(
      Effect.map(Three.Scene, ({ scene }) => {
        const stars = new DataTexture();
        const sky = new Mesh(
          new SphereGeometry(500),
          new MeshBasicMaterial({ map: stars })
        );
        scene.add(sky);
        return sky;
      }),
      // When the app is closed: the sky, its geometry, its material and the stars.
      (sky) => Effect.sync(() => Three.dispose(sky))
    )
  ),
});
```

The systems dispose of what they make. An object your game adds to the scene itself is yours to dispose of. `Three.dispose` removes it from its parent and disposes of every geometry and material that it and everything under it are drawn with, and every texture those materials hold. It disposes of each once, however many parts share it.

It disposes of what the object shares with other objects too, such as a texture a bundle loaded. Three.js uploads a disposed geometry, material or texture again when something still draws with it. In `free`, dispose of only what the entity's object alone uses, as the example above does.

## Read more

- [`Three.instances`](/reference/three/Three#instances), [`Three.objects`](/reference/three/Three#objects), [`Three.batch`](/reference/three/Batch#batch) and [`Three.pool`](/reference/three/Pool#pool) in the API reference.
- [`examples/three`](../../../../../examples/three): ten thousand moving objects.
