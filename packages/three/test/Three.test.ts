/// <reference types="node" />
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, expectTypeOf, it, vi } from "@effect/vitest";
import {
  Action,
  App,
  Assets,
  Color,
  Commands,
  Component,
  Driver,
  EntityId,
  Field,
  Plugin,
  Query,
  Save,
  Smooth,
  System,
  Time,
  Transform2d,
  Transform3d,
  World,
} from "arcadekit";
import type { Entity } from "arcadekit";
import { entityGeneration, entityIndex } from "arcadekit/Ecs";
import type { ComponentDef, ComponentInput, ValueOf } from "arcadekit/Ecs";
import type { BuiltIn, ReadingWorld } from "arcadekit/Services";
import { Cause, Context, Effect, Exit, Layer, Schema, Scope } from "effect";
import {
  BoxGeometry,
  DataTexture,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  SRGBColorSpace,
  ShaderMaterial,
  Color as ThreeColor,
  Vector3,
} from "three";
import type { BufferGeometry, Camera, Scene } from "three";

import { Three } from "../src/index.ts";
import { thrown } from "./checks.ts";

const { Position, Rotation, Scale } = Transform3d;

const Rock = Component.tag("th/Rock", { requires: [Transform3d.Position] });
const Ship = Component.tag("th/Ship", { requires: [Transform3d.Position] });
const FlatRock = Component.tag("th/FlatRock", {
  requires: [Transform2d.Position],
});
const FlatShip = Component.tag("th/FlatShip", {
  requires: [Transform2d.Position],
});
const Hidden = Component.tag("th/Hidden", { storage: "sparse" });
const Heavy = Component.tag("th/Heavy");
const Velocity = Component.define("th/Velocity", {
  x: Field.f32,
  y: Field.f32,
  z: Field.f32,
});
/** How large the game draws an entity, which only a system of its own reads. */
const Size = Component.define("th/Size", { by: Field.f32 });
/** How far a ship leans, which only its object shows. */
const Lean = Component.define("th/Lean", { angle: Field.f32 });

// --- the hand of these tests, which changes a game from outside it ----------------
/** Every component a test puts on an entity, by its name. */
const components: readonly ComponentDef[] = [
  Position,
  Rotation,
  Scale,
  Transform3d.Teleports,
  Transform2d.Position,
  Transform2d.Rotation,
  Transform2d.Scale,
  Transform2d.Teleports,
  Rock,
  Ship,
  FlatRock,
  FlatShip,
  Hidden,
  Heavy,
  Color.Rgb,
  Velocity,
  Size,
  Lean,
];
const named = new Map(components.map((def) => [def.name, def]));
const defOf = (name: string): ComponentDef => {
  const def = named.get(name);
  if (def === undefined) {
    throw new Error(
      `These tests know no component named "${name}". Add it to components.`
    );
  }
  return def;
};

/** A component as an action carries it: its name, and its value if it has one. */
const Part = Schema.Struct({
  component: Schema.String,
  value: Schema.optional(Schema.Record(Schema.String, Schema.Number)),
});
const partOf = (input: ComponentInput) =>
  "def" in input
    ? { component: input.def.name, value: input.value }
    : { component: input.name };
const inputOf = ({ component, value }: typeof Part.Type): ComponentInput => {
  const def = defOf(component);
  return value === undefined ? def : def.of(value);
};

const Spawn = Action.define("th/Spawn", {
  payload: Schema.Struct({ parts: Schema.Array(Part) }),
});
const Add = Action.define("th/Add", {
  payload: Schema.Struct({ entity: EntityId, part: Part }),
});
const Remove = Action.define("th/Remove", {
  payload: Schema.Struct({ entity: EntityId, component: Schema.String }),
});
const Change = Action.define("th/Change", {
  payload: Schema.Struct({
    entity: EntityId,
    component: Schema.String,
    value: Schema.Record(Schema.String, Schema.Number),
  }),
});
const Despawn = Action.define("th/Despawn", {
  payload: Schema.Struct({ entity: EntityId }),
});

/** The actions a test changes its game with between frames. */
const Hand = Plugin.make("th/Hand", {
  handlers: [
    Action.handler(Spawn, function* ({ parts }) {
      return (yield* Commands.spawns(...components)).spawn(
        ...parts.map(inputOf)
      );
    }),
    Action.handler(Add, function* ({ entity, part }) {
      (yield* Commands.spawns(...components)).add(entity, inputOf(part));
    }),
    Action.handler(Remove, function* ({ component, entity }) {
      (yield* Commands).remove(entity, defOf(component));
    }),
    Action.handler(Change, function* ({ component, entity, value }) {
      (yield* World.writes(...components)).set(entity, defOf(component), value);
    }),
    Action.handler(Despawn, function* ({ entity }) {
      (yield* Commands).despawn(entity);
    }),
  ],
});

/** Changes an app's game with the actions of `Hand`, each applied at once. */
const handOf = <E>(app: {
  readonly dispatchByName: (
    name: string,
    payload: unknown
  ) => Effect.Effect<unknown, E>;
}) => {
  const dispatch = Effect.fnUntraced(function* (
    name: string,
    payload: unknown
  ) {
    const exit = yield* Effect.exit(app.dispatchByName(name, payload));
    if (Exit.isFailure(exit)) {
      throw new Error(`${name} was refused: ${Cause.pretty(exit.cause)}`);
    }
    return exit.value;
  });
  return {
    spawn: Effect.fnUntraced(function* (...inputs: readonly ComponentInput[]) {
      const entity = yield* dispatch(Spawn.name, {
        parts: inputs.map(partOf),
      });
      if (!Schema.is(EntityId)(entity)) {
        throw new Error(
          `${Spawn.name} gave ${String(entity)}, which is no entity`
        );
      }
      return entity;
    }),
    add: (entity: Entity, input: ComponentInput) =>
      Effect.asVoid(dispatch(Add.name, { entity, part: partOf(input) })),
    remove: (entity: Entity, def: ComponentDef) =>
      Effect.asVoid(dispatch(Remove.name, { entity, component: def.name })),
    set: <S extends ComponentDef["schema"]>(
      entity: Entity,
      def: ComponentDef<S>,
      value: Partial<ValueOf<S>>
    ) =>
      Effect.asVoid(
        dispatch(Change.name, { entity, component: def.name, value })
      ),
    despawn: (entity: Entity) =>
      Effect.asVoid(dispatch(Despawn.name, { entity })),
  };
};

const geometry = new BoxGeometry(1, 1, 1);
const material = new MeshBasicMaterial();

/** A renderer that draws nothing and notes what it was asked to draw. */
const makeRenderer = () => {
  const renderer = {
    frames: 0,
    scene: undefined as Scene | undefined,
    camera: undefined as Camera | undefined,
    /** How many instances each instanced mesh had when the scene was drawn. */
    counts: [] as number[],
    layer: undefined as unknown as Layer.Layer<Three.Renderer>,
    /** Draws a scene, as the renderer the layer provides does. */
    render(scene: Scene, camera: Camera): void {
      renderer.frames++;
      renderer.scene = scene;
      renderer.camera = camera;
      renderer.counts = scene.children
        .filter((child) => child instanceof InstancedMesh)
        .map((mesh) => mesh.count);
    },
  };
  renderer.layer = Three.layer({
    render: (scene, camera) => renderer.render(scene, camera),
  });
  return renderer;
};

/**
 * An app, which the test closes when it likes, with the world it reads and
 * the hand it changes the game with.
 */
const start = Effect.fnUntraced(function* <E, HU, E2>(
  make: Effect.Effect<App.App<E, HU>, E2, Three.Renderer>,
  renderer: { readonly layer: Layer.Layer<Three.Renderer> }
) {
  const app = yield* make.pipe(Effect.provide(renderer.layer));
  return {
    app,
    world: yield* app.read(World),
    hand: handOf(app),
    close: app.close,
  };
});

/** Which module places the entities of a kind. */
type Transform = typeof Transform3d | typeof Transform2d;

const Rocks = Three.instances(Three.batch("th/Rocks", { geometry, material }), {
  of: Rock,
  transform: Transform3d,
});
const Look = Plugin.make("th/Look", {
  plugins: [Three.plugin, Hand],
  systems: [Rocks],
});
/** A flat game's rocks, placed as it places them. */
const FlatRocks = Three.instances(
  Three.batch("th/FlatRocks", { geometry, material }),
  { of: FlatRock, transform: Transform2d }
);
const FlatLook = Plugin.make("th/FlatLook", {
  plugins: [Three.plugin, Hand],
  systems: [FlatRocks],
});

const meshOf = (scene: Scene | undefined, name: string): InstancedMesh => {
  const found = scene?.children.find((child) => child.name === name);
  if (!(found instanceof InstancedMesh)) {
    throw new Error(`The scene has no instanced mesh named "${name}"`);
  }
  return found;
};

/** The matrices a mesh draws, each as text, in an order that compares. */
const drawn = (mesh: InstancedMesh): string[] => {
  const out: string[] = [];
  for (let i = 0; i < mesh.count; i++) {
    out.push(
      Array.from(mesh.instanceMatrix.array.subarray(i * 16, i * 16 + 16)).join(
        " "
      )
    );
  }
  return out.toSorted();
};

/** The sixteen numbers of each instance a mesh draws, in the order it draws them. */
const rowsOf = (mesh: InstancedMesh): number[][] =>
  Array.from({ length: mesh.count }, (_, i) =>
    Array.from(mesh.instanceMatrix.array.subarray(i * 16, i * 16 + 16))
  );

/** What Three.js itself makes of an entity's place: the matrix it should be drawn with. */
const matrixOf = (world: ReadingWorld, entity: Entity): string => {
  const position = world.get(entity, Position)!;
  const rotation = world.get(entity, Rotation);
  const scale = world.get(entity, Scale);
  const matrix = new Matrix4().compose(
    new Vector3(position.x, position.y, position.z),
    turnOf(rotation),
    scale === undefined
      ? new Vector3(1, 1, 1)
      : new Vector3(scale.x, scale.y, scale.z)
  );
  return Array.from(new Float32Array(matrix.elements)).join(" ");
};

/**
 * The turn a `Rotation` stands for, as Three.js wants it, of length 1:
 * the game's may be of any length, and all zeros is not turned at all.
 */
const turnOf = (
  rotation: { x: number; y: number; z: number; w: number } | undefined
): Quaternion =>
  rotation === undefined
    ? new Quaternion()
    : new Quaternion(
        rotation.x,
        rotation.y,
        rotation.z,
        rotation.w
      ).normalize();

/** The same turn, as a quaternion so many times as long. */
const stretched = (
  turn: { x: number; y: number; z: number; w: number },
  by: number
) => ({ x: turn.x * by, y: turn.y * by, z: turn.z * by, w: turn.w * by });

/** Checks that an object is turned as a `Rotation` says, to six decimals. */
const expectTurned = (
  object: Object3D,
  rotation: { x: number; y: number; z: number; w: number } | undefined
): void => {
  const want = turnOf(rotation);
  expect(object.quaternion.x).toBeCloseTo(want.x, 6);
  expect(object.quaternion.y).toBeCloseTo(want.y, 6);
  expect(object.quaternion.z).toBeCloseTo(want.z, 6);
  expect(object.quaternion.w).toBeCloseTo(want.w, 6);
};

/**
 * The sixteen numbers an entity should be drawn with by a kind of this
 * transform, as Three.js composes them. A flat one is in the plane of x
 * and y, turned about the axis that comes out of it.
 */
const placeOf = (
  world: ReadingWorld,
  entity: Entity,
  transform: Transform
): number[] => {
  if (transform === Transform3d) {
    return matrixOf(world, entity)
      .split(" ")
      .map((text) => Number(text));
  }
  const position = world.get(entity, Transform2d.Position)!;
  const rotation = world.get(entity, Transform2d.Rotation);
  const scale = world.get(entity, Transform2d.Scale);
  return Array.from(
    new Float32Array(
      new Matrix4().compose(
        new Vector3(position.x, position.y, 0),
        new Quaternion().setFromAxisAngle(
          new Vector3(0, 0, 1),
          rotation?.angle ?? 0
        ),
        scale === undefined
          ? new Vector3(1, 1, 1)
          : new Vector3(scale.x, scale.y, 1)
      ).elements
    )
  );
};

/** In order of where they are, which no two entities of a test share. */
const byPlace = (rows: number[][]): number[][] =>
  rows.toSorted(
    (a, b) => a[12]! - b[12]! || a[13]! - b[13]! || a[14]! - b[14]!
  );

/**
 * Checks that a mesh of a kind of this transform draws exactly these
 * entities, each where it is. To six decimals: a turn in the plane is a
 * sine and a cosine here and a quaternion in Three.js, which agree to the
 * last bit but one.
 */
const expectDrawn = (
  mesh: InstancedMesh,
  world: ReadingWorld,
  entities: readonly Entity[],
  transform: Transform
): void => {
  expect(mesh.count).toBe(entities.length);
  const drawnRows = byPlace(rowsOf(mesh));
  const wanted = byPlace(
    entities.map((entity) => placeOf(world, entity, transform))
  );
  for (let i = 0; i < wanted.length; i++) {
    expect(drawnRows[i], `instance ${i}`).toEqual(
      wanted[i]!.map((element) => expect.closeTo(element, 5))
    );
  }
};

const expected = (world: ReadingWorld, entities: readonly Entity[]): string[] =>
  entities.map((entity) => matrixOf(world, entity)).toSorted();

/** A small generator of its own, so that a failing run can be run again. */
const makeRandom = (seed: number) => {
  let state = seed >>> 0;
  const next = (): number => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
  return {
    next,
    int: (below: number) => Math.floor(next() * below),
    quaternion: () =>
      new Quaternion(
        next() - 0.5,
        next() - 0.5,
        next() - 0.5,
        next() - 0.5
      ).normalize(),
  };
};

/** What a system requires, as the compiler reads it. */
type Requires<S> =
  S extends System.System<infer _E, infer R, infer _N, infer _S> ? R : never;

describe("arcadekit's Transform3d, as Three.js reads it", () => {
  it("axisAngle gives the quaternion Three.js gives for the same turn", () => {
    for (const [x, y, z, angle] of [
      [0, 0, 1, Math.PI / 2],
      [0, 1, 0, Math.PI],
      [1, 0, 0, -0.3],
      [0.6, 0, 0.8, 2.5],
      [0, 1, 0, 0],
    ] as const) {
      const ours = Transform3d.axisAngle(x, y, z, angle);
      const theirs = new Quaternion().setFromAxisAngle(
        new Vector3(x, y, z),
        angle
      );
      expect(ours.x).toBeCloseTo(theirs.x, 12);
      expect(ours.y).toBeCloseTo(theirs.y, 12);
      expect(ours.z).toBeCloseTo(theirs.z, 12);
      expect(ours.w).toBeCloseTo(theirs.w, 12);
    }
  });
});

describe("Three.instances", () => {
  it.effect(
    "draws every entity of a kind as one instance of one mesh, where the entity is",
    () =>
      Effect.gen(function* () {
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(App.define({ plugins: [Look] })),
          renderer
        );
        const turn = Transform3d.axisAngle(0, 0, 1, Math.PI / 3);
        const rocks = [
          yield* hand.spawn(Rock, Position.of({ x: 1, y: 2, z: 3 })),
          yield* hand.spawn(
            Rock,
            Position.of({ x: -4, y: 0.5, z: 9 }),
            Scale.of({ x: 2, y: 3, z: 0.5 })
          ),
          yield* hand.spawn(
            Rock,
            Position.of({ x: 7, y: 7, z: 7 }),
            Rotation.of(turn)
          ),
          yield* hand.spawn(
            Rock,
            Position.of({ x: 0, y: -1, z: 0 }),
            Rotation.of(Transform3d.axisAngle(1, 0, 0, 2)),
            Scale.of({ x: 0.25, y: 4, z: 1.5 })
          ),
        ];
        // Not rocks: the same four of another kind, and one that is nowhere.
        yield* hand.spawn(Ship, Position.of({ x: 5, y: 5, z: 5 }));
        yield* hand.spawn(Ship, Position.of({ x: 5, y: 5, z: 5 }), Scale);
        yield* hand.spawn(Ship, Position.of({ x: 5, y: 5, z: 5 }), Rotation);
        yield* hand.spawn(
          Ship,
          Position.of({ x: 5, y: 5, z: 5 }),
          Rotation,
          Scale
        );
        yield* hand.remove(yield* hand.spawn(Rock), Position);
        yield* app.frame();

        const mesh = meshOf(renderer.scene, "th/Rocks");
        expect(mesh.geometry).toBe(geometry);
        expect(mesh.material).toBe(material);
        expect(mesh.count).toBe(4);
        expectDrawn(mesh, world, rocks, Transform3d);
        // One by hand, so that the test does not only agree with Three.js: a
        // rock that is only somewhere is drawn there, upright.
        expect(drawn(mesh)).toContain("1 0 0 0 0 1 0 0 0 0 1 0 1 2 3 1");
        // It is the one mesh of the scene, and it is not culled.
        expect(renderer.scene?.children).toEqual([mesh]);
        expect(mesh.frustumCulled).toBe(false);
      })
  );

  it.effect("draws no instance in a frame its system doesn't run", () =>
    Effect.gen(function* () {
      const phase = { on: true };
      const renderer = makeRenderer();
      const { app, hand } = yield* start(
        App.make(
          App.define({
            plugins: [Three.plugin, Hand],
            systems: [Rocks.pipe(System.runIf(Effect.sync(() => phase.on)))],
          })
        ),
        renderer
      );
      yield* hand.spawn(Rock, Position.of({ x: 1, y: 2, z: 3 }));
      yield* app.frame();
      expect(renderer.counts).toEqual([1]);
      phase.on = false;
      yield* app.frame();
      expect(renderer.counts).toEqual([0]);
      phase.on = true;
      yield* app.frame();
      expect(renderer.counts).toEqual([1]);
    })
  );

  it("does not compile unless it is told which transform places its entities, one of the two modules, whose Position its components require", () => {
    const make = () => new Object3D();
    // A position of a flat game's and a turn in three dimensions.
    const mixed = { ...Transform2d, Rotation: Transform3d.Rotation };
    const kinds = (): void => {
      // @ts-expect-error which transform is not said
      Three.instances(Three.batch("th/Unsaid", { geometry, material }), {
        of: Rock,
      });
      // @ts-expect-error nor for objects
      Three.objects(Three.pool("th/UnsaidObjects", { make }), { of: Ship });
      Three.instances(Three.batch("th/Mixed", { geometry, material }), {
        of: [Rock, FlatRock],
        // @ts-expect-error a mix of the two is neither
        transform: mixed,
      });
      const transforms: readonly Transform[] = [Transform3d, Transform2d];
      const either = transforms[0]!;
      Three.instances(Three.batch("th/Either", { geometry, material }), {
        of: Rock,
        // @ts-expect-error a transform that may be either needs both positions
        transform: either,
      });
      Three.objects(Three.pool("th/Part", { make }), {
        of: Ship,
        // @ts-expect-error a component of one is not the module
        transform: Position,
      });
      Three.instances(Three.batch("th/Nowhere", { geometry, material }), {
        of: Heavy,
        // @ts-expect-error a component that requires no Position
        transform: Transform3d,
      });
      Three.objects(Three.pool("th/NowhereObjects", { make }), {
        of: Heavy,
        // @ts-expect-error nor for objects
        transform: Transform2d,
      });
      Three.instances(Three.batch("th/Lifted", { geometry, material }), {
        of: Rock,
        // @ts-expect-error a rock requires the Position of Transform3d
        transform: Transform2d,
      });
      Three.objects(Three.pool("th/LiftedObjects", { make }), {
        of: [Ship, Heavy],
        // @ts-expect-error nor for objects, of several components
        transform: Transform2d,
      });
      // A kind of the Position itself, or of a list with it, has that Position.
      Three.instances(Three.batch("th/Positions", { geometry, material }), {
        of: Position,
        transform: Transform3d,
      });
      Three.objects(Three.pool("th/HeavyPositions", { make }), {
        of: [Heavy, Transform2d.Position],
        transform: Transform2d,
      });
      Three.instances(Three.batch("th/OtherPosition", { geometry, material }), {
        of: [Heavy, Transform2d.Position],
        // @ts-expect-error the Position of the other module
        transform: Transform3d,
      });
      const bare: ComponentDef = Heavy;
      Three.instances(Three.batch("th/Bare", { geometry, material }), {
        of: bare,
        // @ts-expect-error a component whose names the compiler doesn't read
        transform: Transform3d,
      });
      const bares: readonly ComponentDef[] = [Heavy];
      Three.objects(Three.pool("th/Bares", { make }), {
        of: bares,
        // @ts-expect-error nor for objects, of several components
        transform: Transform2d,
      });
      const loose = (of: typeof Rock | typeof FlatRock, transform: Transform) =>
        Three.instances(Three.batch("th/Loose", { geometry, material }), {
          of,
          // @ts-expect-error a helper that may pair a rock with Transform2d
          transform,
        });
      const tied = <const O extends Three.KindOptions["of"]>(
        of: O,
        transform: Three.TransformOf<O>
      ) =>
        Three.instances(Three.batch("th/Tied", { geometry, material }), {
          of,
          transform,
        });
      tied(Rock, Transform3d);
      tied(Transform3d.Position, Transform3d);
      tied([Rock, bare], Transform3d);
      tied([Rock, FlatRock], either);
      // @ts-expect-error the Position of the other module
      tied(Transform3d.Position, Transform2d);
      // @ts-expect-error a rock beside a component the compiler doesn't read
      tied([Rock, bare], Transform2d);
      // @ts-expect-error a helper of one type for both pairs them too
      tied(Rock, Transform2d);
      // @ts-expect-error nor of either rock
      tied(Math.random() < 0.5 ? Rock : FlatRock, Transform2d);
      void loose;
    };
    void kinds;
    expect(
      [
        Three.instances(Three.batch("th/Flat", { geometry, material }), {
          of: FlatRock,
          transform: Transform2d,
        }),
        Three.objects(Three.pool("th/Solid", { make }), {
          of: Ship,
          transform: Transform3d,
        }),
      ].map((system) => system.name)
    ).toEqual(["th/Flat", "th/Solid"]);
  });

  // One run of the compiler, which the test waits for synchronously: a time
  // limit could not stop it, only fail it after it has finished on a busy
  // machine.
  it(
    "refuses an of that requires no Position, or that the compiler can't read, with the whole reason, first, for either transform and each system",
    { timeout: 0 },
    () => {
      const repo = realpathSync(
        fileURLToPath(new URL("../../..", import.meta.url))
      );
      const dir = mkdtempSync(join(tmpdir(), "three-of-"));
      symlinkSync(
        join(repo, "packages/three/node_modules"),
        join(dir, "node_modules")
      );
      const three = relative(dir, join(repo, "packages/three/src/index.ts"));
      writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
      writeFileSync(
        join(dir, "game.ts"),
        `import { Assets, Component, Transform2d, Transform3d } from "arcadekit";
import type { ComponentDef } from "arcadekit/Ecs";
import { BoxGeometry, MeshBasicMaterial, Object3D } from "three";

import { Three } from "${three}";

const geometry = new BoxGeometry();
const material = new MeshBasicMaterial();
const make = () => new Object3D();
const Heavy = Component.tag("game/Heavy");

Three.instances(Three.batch("game/Rocks", { geometry, material }), { of: Heavy, transform: Transform3d });
Three.instances(Three.batch("game/Cards", { geometry, material }), { of: Heavy, transform: Transform2d });
Three.objects(Three.pool("game/Ships", { make }), { of: Heavy, transform: Transform3d });
Three.objects(Three.pool("game/Pieces", { make }), { of: Heavy, transform: Transform2d });

const Forest = Assets.bundle("game/Forest", { notes: Assets.text("/notes.txt") });
Three.instances(Three.batch("game/Trees", { from: Forest, look: () => ({ geometry, material }) }), { of: Heavy, transform: Transform3d });
Three.objects(Three.pool("game/Deer", { from: Forest, make }), { of: Heavy, transform: Transform2d });

const Rock = Component.tag("game/Rock", { requires: [Transform3d.Position] });
const bare: ComponentDef = Rock;
const bares: readonly ComponentDef[] = [Rock];
Three.instances(Three.batch("game/Bare", { geometry, material }), { of: bare, transform: Transform3d });
Three.objects(Three.pool("game/Bares", { from: Forest, make }), { of: bares, transform: Transform3d });
`
      );
      writeFileSync(
        join(dir, "tsconfig.json"),
        JSON.stringify({
          extends: join(repo, "tsconfig.base.json"),
          compilerOptions: { lib: ["ES2023", "DOM"], types: [] },
          files: ["game.ts"],
        })
      );
      const { stdout } = spawnSync(
        join(repo, "node_modules/.bin/tsc"),
        ["-p", ".", "--pretty", "false"],
        { cwd: dir, encoding: "utf-8" }
      );
      rmSync(dir, { recursive: true });
      const reason = `"The kind's \\"of\\" doesn't require one transform's Position, whichever of its components it is, so an entity spawned with it alone may never be drawn. Add the kind's transform's Position to its component's requires, and type it as that component itself."`;
      const refused = (line: number, column: number, dimensions: 2 | 3) =>
        `game.ts(${line},${column}): error TS2322: Type 'typeof import("${repo}/packages/arcadekit/src/Transform${dimensions}d")' is not assignable to type '{ readonly Position: { readonly name: ${reason}; }; }'.
  The types of 'Position.name' are incompatible between these types.
    Type '"arcadekit/Transform${dimensions}d.Position"' is not assignable to type '${reason}'.`;
      expect(stdout.trimEnd().split(/\n(?=game\.ts)/)).toEqual([
        refused(12, 81, 3),
        refused(13, 81, 2),
        refused(14, 64, 3),
        refused(15, 65, 2),
        refused(18, 113, 3),
        refused(19, 77, 2),
        refused(24, 79, 3),
        refused(25, 78, 3),
      ]);
    }
  );

  it.effect("draws a rotation left at zero as no turn at all", () =>
    Effect.gen(function* () {
      const renderer = makeRenderer();
      const { app, hand } = yield* start(
        App.make(App.define({ plugins: [Look] })),
        renderer
      );
      yield* hand.spawn(Rock, Position.of({ x: 1, y: 2, z: 3 }), Rotation);
      yield* hand.spawn(
        Rock,
        Position.of({ x: 4, y: 5, z: 6 }),
        Rotation,
        Scale.of({ x: 2, y: 2, z: 2 })
      );
      yield* app.frame();
      expect(drawn(meshOf(renderer.scene, "th/Rocks"))).toEqual([
        "1 0 0 0 0 1 0 0 0 0 1 0 1 2 3 1",
        "2 0 0 0 0 2 0 0 0 0 2 0 4 5 6 1",
      ]);
    })
  );

  it.effect(
    "draws a rotation of any length as the turn it stands for, neither skewed nor sized by it",
    () =>
      Effect.gen(function* () {
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(App.define({ plugins: [Look] })),
          renderer
        );
        const quarter = Transform3d.axisAngle(0, 0, 1, Math.PI / 2);
        const rocks = [
          // Three times too long, and a hundredth of what it should be.
          yield* hand.spawn(
            Rock,
            Position.of({ x: 1, y: 0, z: 0 }),
            Rotation.of(stretched(quarter, 3))
          ),
          yield* hand.spawn(
            Rock,
            Position.of({ x: 2, y: 0, z: 0 }),
            Rotation.of(stretched(quarter, 0.01)),
            Scale.of({ x: 2, y: 3, z: 4 })
          ),
          yield* hand.spawn(
            Rock,
            Position.of({ x: 3, y: 0, z: 0 }),
            Rotation.of(stretched(Transform3d.axisAngle(0.6, 0, 0.8, 1.2), 40)),
            Scale.of({ x: 0.5, y: 1, z: 6 })
          ),
        ];
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Rocks");
        // As Three.js draws the same turns made of length 1.
        expectDrawn(mesh, world, rocks, Transform3d);
        // And by hand. A quarter turn about z takes x to y and y to the
        // opposite of x, and leaves z: at the size it has, and no other.
        const rows = byPlace(
          [0, 1, 2].map((i) =>
            Array.from(mesh.instanceMatrix.array.subarray(i * 16, i * 16 + 16))
          )
        );
        const byHand = [
          [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1],
          [0, 2, 0, 0, -3, 0, 0, 0, 0, 0, 4, 0, 2, 0, 0, 1],
        ];
        for (const [i, row] of byHand.entries()) {
          for (let k = 0; k < 16; k++) {
            expect(rows[i]![k], `rock ${i}, element ${k}`).toBeCloseTo(
              row[k]!,
              5
            );
          }
        }
      })
  );

  // A fixed number of frames, which wait on nothing the test does not hand
  // over itself. The limit is there to end a hang, not to time the frames,
  // which take over 15 s on a busy machine.
  it.effect(
    "follows the entities as they move, come and go, and gain and lose a rotation or a scale",
    () =>
      Effect.gen(function* () {
        const random = makeRandom(20_261_116);
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(App.define({ plugins: [Look] })),
          renderer
        );
        const alive: Entity[] = [];
        const place = () =>
          Position.of({
            x: random.next() * 100 - 50,
            y: random.next() * 100 - 50,
            z: random.next() * 100 - 50,
          });
        const turn = () => {
          const { w, x, y, z } = random.quaternion();
          return Rotation.of({ x, y, z, w });
        };
        const size = () =>
          Scale.of({
            x: 0.5 + random.next(),
            y: 0.5 + random.next(),
            z: 0.5 + random.next(),
          });
        for (let frame = 0; frame < 120; frame++) {
          for (let step = 0; step < 12; step++) {
            const roll = random.int(9);
            const one = alive[random.int(alive.length)];
            if (roll < 3 || one === undefined) {
              const parts = [Rock, place()] as ComponentInput[];
              if (random.next() < 0.5) {
                parts.push(turn());
              }
              if (random.next() < 0.5) {
                parts.push(size());
              }
              alive.push(yield* hand.spawn(...parts));
            } else if (roll === 3) {
              yield* hand.despawn(one);
              alive.splice(alive.indexOf(one), 1);
            } else if (roll === 4) {
              yield* hand.add(one, turn());
            } else if (roll === 5) {
              yield* hand.remove(one, Rotation);
            } else if (roll === 6) {
              yield* hand.add(one, size());
            } else if (roll === 7) {
              yield* hand.remove(one, Scale);
            } else {
              yield* hand.add(one, place());
            }
          }
          yield* app.frame();
          const mesh = meshOf(renderer.scene, "th/Rocks");
          expect(mesh.count).toBe(alive.length);
          expectDrawn(mesh, world, alive, Transform3d);
        }
        // All four kinds of table were drawn from along the way.
        expect(
          alive.some((one) => world.has(one, Rotation) && world.has(one, Scale))
        ).toBe(true);
        expect(
          alive.some(
            (one) => world.has(one, Rotation) && !world.has(one, Scale)
          )
        ).toBe(true);
        expect(
          alive.some(
            (one) => !world.has(one, Rotation) && world.has(one, Scale)
          )
        ).toBe(true);
        expect(
          alive.some(
            (one) => !world.has(one, Rotation) && !world.has(one, Scale)
          )
        ).toBe(true);
      }),
    { timeout: 600_000 }
  );

  it.effect(
    "draws only the entities that have every component it was given and none of those it was told to leave out",
    () =>
      Effect.gen(function* () {
        const Heavies = Three.instances(
          Three.batch("th/Heavies", { geometry, material }),
          { of: [Rock, Heavy], transform: Transform3d, without: [Hidden] }
        );
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Heavies] })
          ),
          renderer
        );
        const at = (x: number) => Position.of({ x, y: 0, z: 0 });
        const turn = Rotation.of(Transform3d.axisAngle(0, 1, 0, 1));
        const size = Scale.of({ x: 2, y: 3, z: 4 });
        // One of each kind of table, shown and hidden.
        const shown = [
          yield* hand.spawn(Rock, Heavy, at(1)),
          yield* hand.spawn(Rock, Heavy, at(2), size),
          yield* hand.spawn(Rock, Heavy, at(3), turn),
          yield* hand.spawn(Rock, Heavy, at(4), turn, size),
        ];
        const hidden = [
          yield* hand.spawn(Rock, Heavy, Hidden, at(5)),
          yield* hand.spawn(Rock, Heavy, Hidden, at(6), size),
          yield* hand.spawn(Rock, Heavy, Hidden, at(7), turn),
          yield* hand.spawn(Rock, Heavy, Hidden, at(8), turn, size),
        ];
        // With one of the two components only, of each kind too.
        for (const only of [Rock, Heavy]) {
          yield* hand.spawn(only, at(9));
          yield* hand.spawn(only, at(9), size);
          yield* hand.spawn(only, at(9), turn);
          yield* hand.spawn(only, at(9), turn, size);
        }
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Heavies");
        expect(mesh.count).toBe(4);
        expect(drawn(mesh)).toEqual(expected(world, shown));
        // Shown again, and hidden.
        for (const one of hidden) {
          yield* hand.remove(one, Hidden);
        }
        for (const one of shown) {
          yield* hand.add(one, Hidden);
        }
        yield* app.frame();
        expect(mesh.count).toBe(4);
        expect(drawn(mesh)).toEqual(expected(world, hidden));
      })
  );

  it.effect(
    "makes its mesh once, names it, and hands it over once to be prepared",
    () =>
      Effect.gen(function* () {
        const prepared: InstancedMesh[] = [];
        const Shadows = Three.instances(
          Three.batch("th/Shadows", {
            geometry,
            material,
            prepare: (mesh) => {
              prepared.push(mesh);
              mesh.castShadow = true;
              mesh.frustumCulled = true;
            },
          }),
          { of: Rock, transform: Transform3d }
        );
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Shadows] })
          ),
          renderer
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 0, z: 0 }));
        yield* app.frame();
        yield* app.frame();
        yield* app.tick(1 / 60);
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Shadows");
        expect(prepared).toEqual([mesh]);
        expect(mesh.castShadow).toBe(true);
        // What `prepare` says stands: it is asked last.
        expect(mesh.frustumCulled).toBe(true);
        expect(renderer.scene?.children.length).toBe(1);
      })
  );

  it.effect(
    "doubles its room when it runs out, lets the renderer drop the old buffer, and keeps what it drew",
    () =>
      Effect.gen(function* () {
        const Few = Three.instances(
          Three.batch("th/Few", { geometry, material, capacity: 4 }),
          { of: Rock, transform: Transform3d }
        );
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Few] })
          ),
          renderer
        );
        const rocks: Entity[] = [];
        const more = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            rocks.push(
              yield* hand.spawn(
                Rock,
                Position.of({ x: rocks.length, y: 1, z: 2 })
              )
            );
          }
        });
        yield* more(4);
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Few");
        const first = mesh.instanceMatrix;
        expect(first.array.length).toBe(4 * 16);
        let dropped = 0;
        mesh.addEventListener("dispose", () => {
          dropped++;
        });
        // Full, and not over: nothing is allocated.
        yield* app.frame();
        expect(mesh.instanceMatrix).toBe(first);
        expect(dropped).toBe(0);
        yield* more(1);
        yield* app.frame();
        expect(mesh.instanceMatrix).not.toBe(first);
        expect(mesh.instanceMatrix.array.length).toBe(8 * 16);
        expect(dropped).toBe(1);
        expect(drawn(mesh)).toEqual(expected(world, rocks));
        // Far over, in one frame and across two kinds of table.
        yield* more(40);
        rocks.push(
          yield* hand.spawn(
            Rock,
            Position.of({ x: -1, y: -1, z: -1 }),
            Scale.of({ x: 3, y: 3, z: 3 })
          )
        );
        yield* app.frame();
        expect(mesh.instanceMatrix.array.length).toBe(64 * 16);
        expect(dropped).toBe(2);
        expect(mesh.count).toBe(46);
        expect(drawn(mesh)).toEqual(expected(world, rocks));
        // The room is kept when the entities go.
        const full = mesh.instanceMatrix;
        for (const rock of rocks.splice(2)) {
          yield* hand.despawn(rock);
        }
        yield* app.frame();
        expect(mesh.instanceMatrix).toBe(full);
        expect(mesh.count).toBe(2);
        expect(drawn(mesh)).toEqual(expected(world, rocks));
      })
  );

  it.effect(
    "tells the renderer to send what is drawn and no more, each frame something is",
    () =>
      Effect.gen(function* () {
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(App.define({ plugins: [Look] })),
          renderer
        );
        const rocks = yield* Effect.forEach([0, 1, 2], (x) =>
          hand.spawn(Rock, Position.of({ x, y: 0, z: 0 }))
        );
        yield* app.frame();
        const attribute = meshOf(renderer.scene, "th/Rocks").instanceMatrix;
        expect(attribute.updateRanges).toEqual([{ start: 0, count: 48 }]);
        const sent = attribute.version;
        expect(sent).toBeGreaterThan(0);
        // The renderer empties the list once it has sent it.
        attribute.clearUpdateRanges();
        yield* hand.despawn(rocks[0]!);
        yield* app.frame();
        expect(attribute.updateRanges).toEqual([{ start: 0, count: 32 }]);
        expect(attribute.version).toBe(sent + 1);
        // A renderer that sent nothing in between is not told twice.
        yield* app.frame();
        expect(attribute.updateRanges).toEqual([{ start: 0, count: 32 }]);
        // Nothing to draw: nothing to send.
        yield* hand.despawn(rocks[1]!);
        yield* hand.despawn(rocks[2]!);
        attribute.clearUpdateRanges();
        const before = attribute.version;
        yield* app.frame();
        expect(meshOf(renderer.scene, "th/Rocks").count).toBe(0);
        expect(attribute.updateRanges).toEqual([]);
        expect(attribute.version).toBe(before);
      })
  );

  // Where the last tick left them, and between their last two places.
  it.effect.each([
    [false, false],
    [true, false],
    [true, true],
  ] as const)(
    "allocates no more a frame to draw two thousand moving objects than to draw a thousand (smooth: %s, each of a colour of its own: %s)",
    ([smooth, colored]) =>
      Effect.gen(function* () {
        const count = 1000;
        const Moving = Query.all(Position, Velocity).pipe(
          Query.writes(Position)
        );
        const MovingFlat = Query.all(Transform2d.Position, Velocity).pipe(
          Query.writes(Transform2d.Position)
        );
        const Move = System.tick("th/Move", function* () {
          const { delta } = yield* Time;
          (yield* Query.View(Moving)).eachChunk(
            (from, to, position, velocity) => {
              for (let i = from; i < to; i++) {
                position.x[i] = position.x[i]! + velocity.x[i]! * delta;
                position.y[i] = position.y[i]! + velocity.y[i]! * delta;
                position.z[i] = position.z[i]! + velocity.z[i]! * delta;
              }
            }
          );
          (yield* Query.View(MovingFlat)).eachChunk(
            (from, to, position, velocity) => {
              for (let i = from; i < to; i++) {
                position.x[i] = position.x[i]! + velocity.x[i]! * delta;
                position.y[i] = position.y[i]! + velocity.y[i]! * delta;
              }
            }
          );
        });
        // Half of them in three dimensions, and half in the plane: a kind of
        // each transform.
        const crowd = <const O extends Three.KindOptions["of"]>(
          name: string,
          of: O,
          transform: Three.TransformOf<O>
        ) =>
          Three.instances(
            Three.batch(name, {
              geometry,
              material,
              capacity: count,
              color: colored,
            }),
            {
              of,
              transform,
              smooth,
              ...(colored ? { color: Color.Rgb } : {}),
            }
          );
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [
                Move,
                crowd("th/Crowd", Rock, Transform3d),
                crowd("th/FlatCrowd", FlatRock, Transform2d),
              ],
            })
          ),
          renderer
        );
        const random = makeRandom(5);
        const rocks: Entity[] = [];
        const flatRocks: Entity[] = [];
        // A second crowd of the same mix, taken away once it is measured.
        const more: Entity[] = [];
        for (let i = 0; i < 2 * count; i++) {
          // Of every kind: an eighth each only placed, sized, turned, and
          // both, in three dimensions and in two.
          const flat = i % 8 >= 4;
          const parts = [
            flat ? FlatRock : Rock,
            flat
              ? Transform2d.Position.of({ x: random.next(), y: random.next() })
              : Position.of({
                  x: random.next(),
                  y: random.next(),
                  z: random.next(),
                }),
            Velocity.of({
              x: random.next(),
              y: random.next(),
              z: random.next(),
            }),
          ] as ComponentInput[];
          if (colored) {
            parts.push(
              Color.Rgb.of({
                r: random.next(),
                g: random.next(),
                b: random.next(),
                space: Color.Srgb,
              })
            );
          }
          if (i % 2 === 1) {
            const { w, x, y, z } = random.quaternion();
            parts.push(
              flat
                ? Transform2d.Rotation.of({ angle: random.next() * 6 })
                : Rotation.of({ x, y, z, w })
            );
          }
          if (i % 4 >= 2) {
            parts.push(
              flat
                ? Transform2d.Scale.of({ x: 2, y: 3 })
                : Scale.of({ x: 2, y: 2, z: 2 })
            );
          }
          const entity = yield* hand.spawn(...parts);
          (i >= count ? more : flat ? flatRocks : rocks).push(entity);
        }
        const step = Effect.fnUntraced(function* () {
          yield* app.tick(1 / 60);
          yield* app.frame(0.5);
        });
        // How much the heap grows over one tick and one frame, many times: the
        // middle one, since now and then the collector runs in between.
        const growth = Effect.fnUntraced(function* () {
          const grown: number[] = [];
          for (let i = 0; i < 101; i++) {
            const before = process.memoryUsage().heapUsed;
            yield* step();
            grown.push(process.memoryUsage().heapUsed - before);
          }
          return grown.toSorted((a, b) => a - b)[50]!;
        });
        const startedAt = [
          world.get(rocks[0]!, Position)!.x,
          world.get(flatRocks[0]!, Transform2d.Position)!.x,
        ];
        // Until the loops are compiled, and whatever is made once is made.
        for (let i = 0; i < 200; i++) {
          yield* step();
        }
        const meshes = ["th/Crowd", "th/FlatCrowd"].map((name) =>
          meshOf(renderer.scene, name)
        );
        const attributes = meshes.map((mesh) => mesh.instanceMatrix);
        const buffers = attributes.map((attribute) => attribute.array);
        const ranges = attributes.map((attribute) => attribute.updateRanges[0]);
        const twice = yield* growth();
        for (const entity of more) {
          yield* hand.despawn(entity);
        }
        const once = yield* growth();
        // The smallest thing that can be allocated, a number, is 12 bytes or
        // more: one per object would be 12,000 bytes a frame more for the
        // larger crowd.
        expect(twice - once).toBeLessThan(count);
        // And what each draws into is what it drew into: the same buffer, the
        // same attribute, the same range.
        for (const [k, mesh] of meshes.entries()) {
          expect(mesh.instanceMatrix).toBe(attributes[k]);
          expect(mesh.instanceMatrix.array).toBe(buffers[k]);
          expect(mesh.instanceMatrix.updateRanges[0]).toBe(ranges[k]);
        }
        // They did move, and they were drawn where they are.
        expect(renderer.frames).toBe(402);
        expect(renderer.counts).toEqual([count / 2, count / 2]);
        // All the way to the tick they are at, which is where both draw them.
        yield* app.frame(1);
        expect(world.get(rocks[0]!, Position)!.x).toBeGreaterThan(
          startedAt[0]! + 0.01
        );
        expect(
          world.get(flatRocks[0]!, Transform2d.Position)!.x
        ).toBeGreaterThan(startedAt[1]! + 0.01);
        expectDrawn(meshes[0]!, world, rocks, Transform3d);
        expectDrawn(meshes[1]!, world, flatRocks, Transform2d);
      })
  );

  it.effect(
    "takes its mesh out of the scene and disposes of it, with its geometry and material, when the app's scope closes",
    () =>
      Effect.gen(function* () {
        const renderer = makeRenderer();
        const { app, close, hand } = yield* start(
          App.make(App.define({ plugins: [Look] })),
          renderer
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 0, z: 0 }));
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Rocks");
        const disposed: string[] = [];
        mesh.addEventListener("dispose", () => disposed.push("mesh"));
        geometry.addEventListener("dispose", () => disposed.push("geometry"));
        material.addEventListener("dispose", () => disposed.push("material"));
        yield* close;
        expect(disposed).toEqual(["mesh", "geometry", "material"]);
        expect(mesh.parent).toBeNull();
        expect(renderer.scene?.children).toEqual([]);
      })
  );
});

describe("a flat game's Transform2d", () => {
  const Flat = Transform2d;
  const at = (x: number, y: number) => Flat.Position.of({ x, y });

  it.effect(
    "is drawn by a kind of Three.instances that names it in the plane of x and y, turned about the axis that comes out of it",
    () =>
      Effect.gen(function* () {
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(App.define({ plugins: [FlatLook] })),
          renderer
        );
        const rocks = [
          yield* hand.spawn(FlatRock, at(3, 4)),
          yield* hand.spawn(FlatRock, at(-1, 2), Flat.Scale.of({ x: 2, y: 5 })),
          yield* hand.spawn(
            FlatRock,
            at(6, -7),
            Flat.Rotation.of({ angle: Math.PI / 2 })
          ),
          yield* hand.spawn(
            FlatRock,
            at(0.5, 9),
            Flat.Rotation.of({ angle: 0.7 }),
            Flat.Scale.of({ x: 3, y: 0.5 })
          ),
        ];
        // Not rocks, and one that is nowhere.
        yield* hand.spawn(FlatShip, at(8, 8));
        yield* hand.spawn(FlatShip, at(8, 8), Flat.Rotation, Flat.Scale);
        yield* hand.remove(
          yield* hand.spawn(FlatRock, Flat.Rotation.of({ angle: 1 })),
          Flat.Position
        );
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/FlatRocks");
        expectDrawn(mesh, world, rocks, Transform2d);
        // By hand, so that the test does not only agree with Three.js. Only
        // somewhere; sized; and a quarter turn, which takes x to y.
        expect(drawn(mesh)).toContain("1 0 0 0 0 1 0 0 0 0 1 0 3 4 0 1");
        expect(drawn(mesh)).toContain("2 0 0 0 0 5 0 0 0 0 1 0 -1 2 0 1");
        const quarter = byPlace(rowsOf(mesh)).find((row) => row[12] === 6)!;
        expect(quarter[0]).toBeCloseTo(0, 6);
        expect(quarter[1]).toBeCloseTo(1, 6);
        expect(quarter[4]).toBeCloseTo(-1, 6);
        expect(quarter[5]).toBeCloseTo(0, 6);
        expect(quarter.slice(8)).toEqual([0, 0, 1, 0, 6, -7, 0, 1]);
      })
  );

  it.effect(
    "is all that a kind of it reads of an entity with both positions, and none of what a kind of Transform3d reads",
    () =>
      Effect.gen(function* () {
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Rocks, FlatRocks],
            })
          ),
          renderer
        );
        // Both positions, and a turn and a size of each module.
        const both = yield* hand.spawn(
          Rock,
          FlatRock,
          Position.of({ x: 1, y: 2, z: 3 }),
          Rotation.of(Transform3d.axisAngle(1, 0, 0, Math.PI / 2)),
          Scale.of({ x: 4, y: 4, z: 4 }),
          at(10, 20),
          Flat.Rotation.of({ angle: Math.PI / 2 }),
          Flat.Scale.of({ x: 2, y: 3 })
        );
        const solid = yield* hand.spawn(
          Rock,
          Position.of({ x: 5, y: 6, z: 7 })
        );
        const flat = yield* hand.spawn(FlatRock, at(30, 40));
        yield* app.frame();
        const rocks = meshOf(renderer.scene, "th/Rocks");
        const flatRocks = meshOf(renderer.scene, "th/FlatRocks");
        expectDrawn(rocks, world, [both, solid], Transform3d);
        expectDrawn(flatRocks, world, [both, flat], Transform2d);
        // By hand, so that the test does not only agree with Three.js: in the
        // plane, a quarter turn about the axis out of it, at its flat size, and
        // nothing of its place, turn or size in three dimensions.
        const inPlane = byPlace(rowsOf(flatRocks))[0]!;
        const wanted = [0, 2, 0, 0, -3, 0, 0, 0, 0, 0, 1, 0, 10, 20, 0, 1];
        for (let k = 0; k < 16; k++) {
          expect(inPlane[k], `element ${k}`).toBeCloseTo(wanted[k]!, 6);
        }
        // A change to either is drawn by its own kind and by no other.
        yield* hand.set(both, Flat.Position, { x: 11 });
        yield* hand.set(both, Position, { z: 9 });
        yield* app.frame();
        expect(byPlace(rowsOf(flatRocks))[0]!.slice(12)).toEqual([
          11, 20, 0, 1,
        ]);
        expect(byPlace(rowsOf(rocks))[0]!.slice(12)).toEqual([1, 2, 9, 1]);
      })
  );

  // A fixed number of frames, as in Three.instances: the limit only ends a
  // hang.
  it.effect(
    "is drawn by a kind of its own beside a kind of Transform3d, each from its own, whatever an entity has of the other",
    () =>
      Effect.gen(function* () {
        const random = makeRandom(404);
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Rocks, FlatRocks],
            })
          ),
          renderer
        );
        const alive: Entity[] = [];
        const place = () =>
          at(random.next() * 100 - 50, random.next() * 100 - 50);
        const turn = () => Flat.Rotation.of({ angle: random.next() * 7 - 3.5 });
        const size = () =>
          Flat.Scale.of({ x: 0.5 + random.next(), y: 0.5 + random.next() });
        for (let frame = 0; frame < 100; frame++) {
          for (let step = 0; step < 12; step++) {
            const roll = random.int(10);
            const one = alive[random.int(alive.length)];
            if (roll < 3 || one === undefined) {
              const parts: ComponentInput[] = [];
              // Most are flat; some are in three dimensions; a few are both.
              const kind = random.int(6);
              if (kind !== 0) {
                parts.push(FlatRock, place());
              }
              if (kind === 0 || kind === 1) {
                parts.push(
                  Rock,
                  Position.of({
                    x: random.next() * 100,
                    y: random.next() * 100,
                    z: random.next() * 100,
                  })
                );
              }
              if (random.next() < 0.5) {
                parts.push(turn());
              }
              if (random.next() < 0.5) {
                parts.push(size());
              }
              if (random.next() < 0.2) {
                const { w, x, y, z } = random.quaternion();
                parts.push(Rotation.of({ x, y, z, w }));
              }
              if (random.next() < 0.2) {
                parts.push(Scale.of({ x: 2, y: 3, z: 4 }));
              }
              alive.push(yield* hand.spawn(...parts));
            } else if (roll === 3) {
              yield* hand.despawn(one);
              alive.splice(alive.indexOf(one), 1);
            } else if (roll === 4) {
              yield* hand.add(one, turn());
            } else if (roll === 5) {
              yield* hand.remove(one, Flat.Rotation);
            } else if (roll === 6) {
              yield* hand.add(one, size());
            } else if (roll === 7) {
              yield* hand.remove(one, Flat.Scale);
            } else if (roll === 8 && world.has(one, Flat.Position)) {
              yield* hand.add(one, place());
            } else if (world.has(one, Flat.Position)) {
              // Lifted out of the plane, or put back in it.
              if (world.has(one, Position)) {
                yield* hand.remove(one, Position);
              } else {
                yield* hand.add(
                  one,
                  Position.of({ x: frame, y: step, z: -frame })
                );
                yield* hand.add(one, Rock);
              }
            }
          }
          yield* app.frame();
          expectDrawn(
            meshOf(renderer.scene, "th/Rocks"),
            world,
            alive.filter(
              (one) => world.has(one, Rock) && world.has(one, Position)
            ),
            Transform3d
          );
          expectDrawn(
            meshOf(renderer.scene, "th/FlatRocks"),
            world,
            alive.filter(
              (one) => world.has(one, FlatRock) && world.has(one, Flat.Position)
            ),
            Transform2d
          );
        }
        // All of it was drawn from along the way.
        const has = (...parts: Parameters<typeof world.has>[1][]) =>
          alive.some((one) => parts.every((part) => world.has(one, part)));
        expect(has(FlatRock, Flat.Position, Flat.Rotation, Flat.Scale)).toBe(
          true
        );
        expect(has(FlatRock, Flat.Position, Rock, Position)).toBe(true);
        expect(
          alive.some(
            (one) =>
              world.has(one, Flat.Position) &&
              !world.has(one, Position) &&
              !world.has(one, Flat.Rotation) &&
              !world.has(one, Flat.Scale)
          )
        ).toBe(true);
        expect(alive.length).toBeGreaterThan(50);
      }),
    { timeout: 600_000 }
  );

  it.effect(
    "is drawn only for the entities that have every component it was given and none of those it was told to leave out",
    () =>
      Effect.gen(function* () {
        const Heavies = Three.instances(
          Three.batch("th/FlatHeavies", { geometry, material }),
          { of: [FlatRock, Heavy], transform: Transform2d, without: [Hidden] }
        );
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Heavies] })
          ),
          renderer
        );
        const turn = Flat.Rotation.of({ angle: 1 });
        const size = Flat.Scale.of({ x: 2, y: 3 });
        // One of each kind of table, shown and hidden.
        const shown = [
          yield* hand.spawn(FlatRock, Heavy, at(1, 0)),
          yield* hand.spawn(FlatRock, Heavy, at(2, 0), size),
          yield* hand.spawn(FlatRock, Heavy, at(3, 0), turn),
          yield* hand.spawn(FlatRock, Heavy, at(4, 0), turn, size),
        ];
        const hidden = [
          yield* hand.spawn(FlatRock, Heavy, Hidden, at(5, 0)),
          yield* hand.spawn(FlatRock, Heavy, Hidden, at(6, 0), size),
          yield* hand.spawn(FlatRock, Heavy, Hidden, at(7, 0), turn),
          yield* hand.spawn(FlatRock, Heavy, Hidden, at(8, 0), turn, size),
        ];
        for (const only of [FlatRock, Heavy]) {
          yield* hand.spawn(only, at(9, 0));
          yield* hand.spawn(only, at(9, 0), size);
          yield* hand.spawn(only, at(9, 0), turn);
          yield* hand.spawn(only, at(9, 0), turn, size);
        }
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/FlatHeavies");
        expectDrawn(mesh, world, shown, Transform2d);
        for (const one of hidden) {
          yield* hand.remove(one, Hidden);
        }
        for (const one of shown) {
          yield* hand.add(one, Hidden);
        }
        yield* app.frame();
        expectDrawn(mesh, world, hidden, Transform2d);
      })
  );

  it.effect(
    "places an object of Three.objects in the plane, and leaves the rest of it as it was made",
    () =>
      Effect.gen(function* () {
        const made: { readonly object: Object3D; readonly entity: Entity }[] =
          [];
        const freed: Entity[] = [];
        const Cards = Three.objects(
          Three.pool("th/Cards", {
            make: (entity) => {
              const object = new Group();
              // In front of the plane, tipped about x, and deep: the game's own.
              object.position.z = 5;
              object.rotation.x = 0.25;
              object.scale.z = 4;
              made.push({ object, entity });
              return object;
            },
            free: (_, entity) => {
              freed.push(entity);
            },
          }),
          { of: FlatShip, transform: Transform2d, without: [Hidden] }
        );
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Cards] })
          ),
          renderer
        );
        const objectOf = (entity: Entity): Object3D =>
          made.findLast((one) => one.entity === entity)!.object;
        const plain = yield* hand.spawn(FlatShip, at(1, 2));
        const whole = yield* hand.spawn(
          FlatShip,
          at(-3, -4),
          Flat.Rotation.of({ angle: 0.5 }),
          Flat.Scale.of({ x: 2, y: 3 })
        );
        // Turned and sized, and nowhere; and hidden.
        yield* hand.remove(
          yield* hand.spawn(FlatShip, Flat.Rotation, Flat.Scale),
          Flat.Position
        );
        yield* hand.spawn(
          FlatShip,
          Hidden,
          at(9, 9),
          Flat.Rotation,
          Flat.Scale
        );
        yield* app.frame();
        expect(
          made
            .map((one) => one.entity)
            .toSorted((a, b) => entityIndex(a) - entityIndex(b))
        ).toEqual([plain, whole]);
        expect(objectOf(plain).position.toArray()).toEqual([1, 2, 5]);
        expect(objectOf(plain).rotation.z).toBe(0);
        expect(objectOf(plain).scale.toArray()).toEqual([1, 1, 4]);
        expect(objectOf(whole).position.toArray()).toEqual([-3, -4, 5]);
        expect(objectOf(whole).rotation.x).toBe(0.25);
        expect(objectOf(whole).rotation.z).toBe(0.5);
        expect(objectOf(whole).scale.toArray()).toEqual([2, 3, 4]);
        // It follows its entity, and is not made again.
        yield* hand.set(whole, Flat.Position, { x: 10, y: 20 });
        yield* hand.set(whole, Flat.Rotation, { angle: 1.5 });
        yield* hand.set(whole, Flat.Scale, { x: 5, y: 6 });
        yield* app.frame();
        expect(made.length).toBe(2);
        expect(objectOf(whole).position.toArray()).toEqual([10, 20, 5]);
        expect(objectOf(whole).rotation.z).toBe(1.5);
        expect(objectOf(whole).scale.toArray()).toEqual([5, 6, 4]);
        // One that is no longer turned, or sized, is as one that never was:
        // in the plane only, the rest as it was made.
        yield* hand.remove(whole, Flat.Rotation);
        yield* app.frame();
        expect(objectOf(whole).rotation.z).toBe(0);
        expect(objectOf(whole).rotation.x).toBe(0.25);
        expect(objectOf(whole).scale.toArray()).toEqual([5, 6, 4]);
        yield* hand.remove(whole, Flat.Scale);
        yield* app.frame();
        expect(objectOf(whole).scale.toArray()).toEqual([1, 1, 4]);
        // What the game then sets is left alone.
        objectOf(whole).rotation.z = 2;
        objectOf(whole).scale.x = 7;
        yield* app.frame();
        expect(objectOf(whole).rotation.z).toBe(2);
        expect(objectOf(whole).scale.x).toBe(7);
        // Given a place in three dimensions as well, it stays where its flat
        // one puts it: its kind reads nothing of Transform3d.
        yield* hand.add(plain, Position.of({ x: 7, y: 8, z: 9 }));
        yield* hand.add(plain, Rotation.of(Transform3d.axisAngle(1, 0, 0, 1)));
        yield* hand.add(plain, Scale.of({ x: 6, y: 6, z: 6 }));
        yield* app.frame();
        expect(objectOf(plain).position.toArray()).toEqual([1, 2, 5]);
        expect(objectOf(plain).rotation.toArray()).toEqual([0.25, 0, 0, "XYZ"]);
        expect(objectOf(plain).scale.toArray()).toEqual([1, 1, 4]);
        expect(made.length).toBe(2);
        // And it goes with its entity like any other.
        yield* hand.despawn(plain);
        yield* hand.add(whole, Hidden);
        yield* app.frame();
        expect(
          freed.toSorted((a, b) => entityIndex(a) - entityIndex(b))
        ).toEqual(
          [plain, whole].toSorted((a, b) => entityIndex(a) - entityIndex(b))
        );
        expect(renderer.scene?.children).toEqual([]);
      })
  );

  it.effect(
    "keeps what it knows of its objects when a frame brings so many more that its room has to grow",
    () =>
      Effect.gen(function* () {
        const made = new Map<Entity, Object3D>();
        const Cards = Three.objects(
          Three.pool("th/ManyCards", {
            make: (entity) => {
              const object = new Group();
              object.rotation.x = 0.25;
              made.set(entity, object);
              return object;
            },
          }),
          { of: FlatShip, transform: Transform2d }
        );
        const { app, hand } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Cards] })
          ),
          makeRenderer()
        );
        const first = yield* hand.spawn(
          FlatShip,
          at(1, 1),
          Flat.Rotation.of({ angle: 2 })
        );
        yield* app.frame();
        expect(made.get(first)!.rotation.z).toBe(2);
        // In one frame: the first is no longer turned, and a crowd arrives
        // after it, more than there was room for.
        yield* hand.remove(first, Flat.Rotation);
        for (let i = 0; i < 200; i++) {
          yield* hand.spawn(FlatShip, at(i, 2));
        }
        yield* app.frame();
        expect(made.size).toBe(201);
        // Its turn in the plane is gone, and the turn it was made with is not.
        expect(made.get(first)!.rotation.z).toBe(0);
        expect(made.get(first)!.rotation.x).toBe(0.25);
      })
  );

  it.effect(
    "is listed by Three.plugin, so that a flat game that is drawn saves and loads",
    () =>
      Effect.gen(function* () {
        const Flatland = Plugin.make("th/Flatland", {
          plugins: [Three.plugin, Hand],
          systems: [FlatRocks],
        });
        const first = yield* start(
          App.make(App.define({ plugins: [Flatland] })),
          makeRenderer()
        );
        const rock = yield* first.hand.spawn(
          FlatRock,
          at(4, 5),
          Flat.Rotation.of({ angle: 1 }),
          Flat.Scale.of({ x: 2, y: 2 })
        );
        const save = yield* Effect.exit(Save.make(first.app));
        if (Exit.isFailure(save)) {
          throw new Error("The game could not be saved");
        }
        const renderer = makeRenderer();
        const { app, world } = yield* start(
          App.make(App.define({ plugins: [Flatland] }), { save: save.value }),
          renderer
        );
        expect(world.hash()).toBe(first.world.hash());
        yield* app.frame();
        expectDrawn(
          meshOf(renderer.scene, "th/FlatRocks"),
          world,
          [rock],
          Transform2d
        );
      })
  );
});

describe("an entity drawn between two ticks", () => {
  const Flat = Transform2d;
  /** Moves every rock ten along x a tick, and every flat one too. */
  const Slide = System.tick("th/Slide", function* () {
    (yield* Query.View(Query.all(Position).pipe(Query.writes(Position)))).each(
      (position) => {
        position.x += 10;
      }
    );
    (yield* Query.View(
      Query.all(Flat.Position).pipe(Query.writes(Flat.Position))
    )).each((position) => {
      position.x += 10;
    });
  });
  const smoothed = <const O extends Three.KindOptions["of"]>(
    name: string,
    of: O,
    transform: Three.TransformOf<O>
  ) =>
    Three.instances(Three.batch(name, { geometry, material }), {
      of,
      transform,
      without: [Hidden],
      smooth: true,
    });
  const Smoothed = smoothed("th/Smoothed", Rock, Transform3d);
  /** A flat game's rocks, drawn so. */
  const SmoothedFlat = smoothed("th/SmoothedFlat", FlatRock, Transform2d);
  const plugins = [Three.plugin, Hand] as const;
  /** A game whose rocks slide, and the systems that draw them. */
  const play = Effect.fnUntraced(function* (
    game: App.Game<
      readonly System.System<never, BuiltIn | Three.Scene>[],
      readonly [],
      typeof plugins
    >
  ) {
    const renderer = makeRenderer();
    const { app, hand, world } = yield* start(App.make(game), renderer);
    return {
      app,
      hand,
      world,
      renderer,
      mesh: () => meshOf(renderer.scene, "th/Smoothed"),
      flatMesh: () => meshOf(renderer.scene, "th/SmoothedFlat"),
    };
  });
  /** The sixteen numbers of the instance that is at this height: no two of a test share one. */
  const rowAt = (mesh: InstancedMesh, y: number): number[] => {
    for (let i = 0; i < mesh.count; i++) {
      const row = Array.from(
        mesh.instanceMatrix.array.subarray(i * 16, i * 16 + 16)
      );
      if (Math.abs(row[13]! - y) < 1e-4) {
        return row;
      }
    }
    throw new Error(`Nothing is drawn at height ${y}`);
  };
  const xAt = (mesh: InstancedMesh, y: number): number => rowAt(mesh, y)[12]!;

  it.effect(
    "is where it is the first frame it is seen, and from then on between where it was a tick ago and where it is",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed] })
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        // Never drawn before: there is nowhere to come from, whatever the frame.
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(0);
        yield* app.tick(1);
        // Just after the tick it is still where it was, and then on its way.
        yield* app.frame(0);
        expect(xAt(mesh(), 1)).toBe(0);
        yield* app.frame(0.25);
        expect(xAt(mesh(), 1)).toBe(2.5);
        yield* app.frame(0.75);
        expect(xAt(mesh(), 1)).toBe(7.5);
        // A tick later the place it has come to is the one it comes from.
        yield* app.tick(1);
        yield* app.frame(0);
        expect(xAt(mesh(), 1)).toBe(10);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(15);
        // No further than where it is, and no further back than where it was.
        yield* app.frame(1);
        expect(xAt(mesh(), 1)).toBe(20);
        yield* app.frame(3);
        expect(xAt(mesh(), 1)).toBe(20);
        yield* app.frame(-2);
        expect(xAt(mesh(), 1)).toBe(10);
      })
  );

  it.effect(
    "is where the last tick left it in a frame run by hand without an alpha",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed] })
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        yield* app.frame();
        yield* app.tick(1);
        yield* app.frame();
        expect(xAt(mesh(), 1)).toBe(10);
        yield* app.tick(1);
        yield* app.frame();
        expect(xAt(mesh(), 1)).toBe(20);
      })
  );

  it.effect(
    "is drawn between its last two places when its id is past what 32 bits hold",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed] })
        );
        // A slot given out 1,100 times: the next entity in it has such an id.
        for (let n = 0; n < 1100; n++) {
          yield* hand.despawn(yield* hand.spawn(Rock));
        }
        const rock = yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        expect(rock).toBeGreaterThan(2 ** 32);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(0);
        yield* app.tick(1);
        // It is known for the entity it was a frame ago, and is on its way.
        yield* app.frame(0.25);
        expect(xAt(mesh(), 1)).toBe(2.5);
        yield* app.frame(0.75);
        expect(xAt(mesh(), 1)).toBe(7.5);
      })
  );

  it.effect(
    "comes from where it was last drawn when several ticks ran since, and stays between the two when none did",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed] })
        );
        const rock = yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        yield* app.frame();
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(5);
        // Three ticks and then a frame: from 10, where it was, to 40.
        yield* app.tick(1);
        yield* app.tick(1);
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(25);
        // Frames with no tick between them: the same two places.
        yield* app.frame(0.1);
        expect(xAt(mesh(), 1)).toBe(13);
        yield* app.frame(0.9);
        expect(xAt(mesh(), 1)).toBe(37);
        // Moved with no tick, by an action: it goes there from
        // where it was coming from.
        yield* hand.set(rock, Position, { x: 110 });
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(60);
      })
  );

  it.effect(
    "draws an entity it has not been drawing where it is: a new one, one in a slot that was another's, one that was hidden",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed] })
        );
        const old = yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        const hidden = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 2, z: 0 })
        );
        yield* app.frame();
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(5);
        // Gone, and its slot taken by another, far away: not drawn on the way
        // from where the old one was.
        yield* hand.despawn(old);
        const fresh = yield* hand.spawn(
          Rock,
          Position.of({ x: 500, y: 3, z: 0 })
        );
        expect(entityIndex(fresh)).toBe(entityIndex(old));
        yield* hand.add(hidden, Hidden);
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(mesh().count).toBe(1);
        expect(xAt(mesh(), 3)).toBe(510);
        // From its second frame on it is on its way like any other.
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 3)).toBe(515);
        // Shown again after frames in which it was not drawn: where it is.
        yield* hand.remove(hidden, Hidden);
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 2)).toBe(40);
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 2)).toBe(45);
      })
  );

  it.effect("starts over when its system did not run for a frame", () =>
    Effect.gen(function* () {
      const Phase = { on: true };
      const Gated = Smoothed.pipe(System.runIf(Effect.sync(() => Phase.on)));
      const { app, hand, mesh } = yield* play(
        App.define({ plugins, systems: [Slide, Gated] })
      );
      yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
      yield* app.frame();
      yield* app.tick(1);
      yield* app.frame(0.5);
      expect(xAt(mesh(), 1)).toBe(5);
      Phase.on = false;
      yield* app.tick(1);
      yield* app.frame(0.5);
      Phase.on = true;
      yield* app.tick(1);
      yield* app.frame(0.5);
      // Not from 10, where it was last drawn from, two frames ago.
      expect(xAt(mesh(), 1)).toBe(30);
    })
  );

  it.effect(
    "is drawn where it is when it went further in a tick than it was told an entity can",
    () =>
      Effect.gen(function* () {
        const wrapping = <const O extends Three.KindOptions["of"]>(
          name: string,
          of: O,
          transform: Three.TransformOf<O>
        ) =>
          Three.instances(Three.batch(name, { geometry, material }), {
            of,
            transform,
            smooth: true,
            snap: 50,
          });
        const { app, flatMesh, hand, mesh } = yield* play(
          App.define({
            plugins,
            systems: [
              Slide,
              wrapping("th/Smoothed", Rock, Transform3d),
              wrapping("th/SmoothedFlat", FlatRock, Transform2d),
            ],
          })
        );
        const rock = yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        const card = yield* hand.spawn(
          FlatRock,
          Flat.Position.of({ x: 0, y: 2 })
        );
        yield* app.frame();
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(5);
        expect(xAt(flatMesh(), 2)).toBe(5);
        // Off one edge and in at the other: not drawn crossing the screen.
        yield* hand.set(rock, Position, { x: -400 });
        yield* hand.set(card, Flat.Position, { x: 300 });
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(-390);
        expect(xAt(flatMesh(), 2)).toBe(310);
        // And on its way again from there.
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(-385);
        expect(xAt(flatMesh(), 2)).toBe(315);
        // Wherever it went: up and away as well as along.
        yield* hand.set(rock, Position, { x: -380, y: 91, z: 60 });
        yield* hand.set(card, Flat.Position, { x: 320, y: 92 });
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(rowAt(mesh(), 91).slice(12, 15)).toEqual([-370, 91, 60]);
        expect(rowAt(flatMesh(), 92).slice(12, 15)).toEqual([330, 92, 0]);
        yield* hand.set(rock, Position, { y: 1, z: 0 });
        yield* app.tick(1);
        yield* app.frame(1);
        // Exactly as far as it may go is not too far.
        // (It is at -360 now, and goes ten more with the tick.)
        yield* hand.set(rock, Position, { x: -320 });
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(-335);
        // And a hair further is.
        yield* hand.set(rock, Position, { x: -269.5 });
        yield* app.tick(1);
        yield* app.frame(0.5);
        expect(xAt(mesh(), 1)).toBe(-259.5);
      })
  );

  it.effect(
    "is drawn where it landed when it teleported, as a camera of the game's own puts it, with no distance given",
    () =>
      Effect.gen(function* () {
        const followed: number[] = [];
        const followedFlat: number[] = [];
        const Follow = System.frame("th/Follow", function* () {
          const solid = yield* Transform3d.smooth;
          const flat = yield* Transform2d.smooth;
          (yield* Query.View(Query.all(Position).pipe(Query.with(Rock)))).each(
            (position, entity) => {
              followed.push(solid.position(entity, position).x);
            }
          );
          (yield* Query.View(
            Query.all(Flat.Position).pipe(Query.with(FlatRock))
          )).each((position, entity) => {
            followedFlat.push(flat.position(entity, position).x);
          });
        });
        const { app, flatMesh, hand, mesh } = yield* play(
          App.define({
            plugins,
            systems: [Slide, Smoothed, SmoothedFlat, Follow],
          })
        );
        const rock = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          Transform3d.Teleports
        );
        const card = yield* hand.spawn(
          FlatRock,
          Flat.Position.of({ x: 0, y: 2 }),
          Flat.Teleports
        );
        const drawn: number[] = [];
        const drawnFlat: number[] = [];
        const draw = Effect.fnUntraced(function* (alpha: number) {
          yield* app.frame(alpha);
          drawn.push(xAt(mesh(), 1));
          drawnFlat.push(xAt(flatMesh(), 2));
        });
        yield* draw(1);
        yield* app.tick(1);
        yield* draw(0.5);
        // Off one edge and in at the other, as a teleport.
        yield* hand.set(rock, Position, { x: -400 });
        yield* hand.set(rock, Transform3d.Teleports, { count: 1 });
        yield* hand.set(card, Flat.Position, { x: 300 });
        yield* hand.set(card, Flat.Teleports, { count: 1 });
        yield* app.tick(1);
        yield* draw(0.5);
        yield* app.tick(1);
        yield* draw(0.5);
        expect(drawn).toEqual([0, 5, -390, -385]);
        expect(drawnFlat).toEqual([0, 5, 310, 315]);
        expect(followed).toEqual(drawn);
        expect(followedFlat).toEqual(drawnFlat);
      })
  );

  it.effect(
    "draws an entity in a slot that was another's turned and sized as it is, not on the way from the other's",
    () =>
      Effect.gen(function* () {
        const { app, flatMesh, hand, mesh, world } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed, SmoothedFlat] })
        );
        const olds = [
          yield* hand.spawn(
            Rock,
            Position.of({ x: 0, y: 1, z: 0 }),
            Rotation.of(Transform3d.axisAngle(0, 0, 1, 0.2)),
            Scale.of({ x: 1, y: 1, z: 1 })
          ),
          yield* hand.spawn(
            FlatRock,
            Flat.Position.of({ x: 0, y: 2 }),
            Flat.Rotation.of({ angle: 0.2 }),
            Flat.Scale.of({ x: 1, y: 1 })
          ),
        ];
        yield* app.frame();
        yield* app.tick(1);
        yield* app.frame(0.5);
        // Both gone, and their slots taken at once, the second's first.
        yield* hand.despawn(olds[0]!);
        yield* hand.despawn(olds[1]!);
        const flat = yield* hand.spawn(
          FlatRock,
          Flat.Position.of({ x: 100, y: 4 }),
          Flat.Rotation.of({ angle: 2.5 }),
          Flat.Scale.of({ x: 6, y: 7 })
        );
        const solid = yield* hand.spawn(
          Rock,
          Position.of({ x: 100, y: 3, z: 0 }),
          Rotation.of(Transform3d.axisAngle(0, 0, 1, 2.5)),
          Scale.of({ x: 6, y: 7, z: 8 })
        );
        expect(
          [entityIndex(flat), entityIndex(solid)].toSorted((a, b) => a - b)
        ).toEqual(
          olds.map((one) => entityIndex(one)).toSorted((a, b) => a - b)
        );
        yield* app.tick(1);
        yield* app.frame(0.5);
        expectDrawn(mesh(), world, [solid], Transform3d);
        expectDrawn(flatMesh(), world, [flat], Transform2d);
      })
  );

  it.effect(
    "turns by the shorter way and grows evenly, in three dimensions",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed] })
        );
        // About an axis that leans, so that every number of the turn changes.
        const quarter = Transform3d.axisAngle(0.6, 0, 0.8, Math.PI / 2);
        const rock = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          Rotation.of({ x: 0, y: 0, z: 0, w: 1 }),
          Scale.of({ x: 1, y: 1, z: 1 })
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 2, z: 0 }), Rotation);
        yield* app.frame();
        yield* hand.set(rock, Rotation, quarter);
        yield* hand.set(rock, Scale, { x: 3, y: 5, z: 7 });
        yield* app.tick(1);
        yield* app.frame(0.5);
        // Half of a quarter turn, at twice, three and four times the size.
        const eighth = new Matrix4().compose(
          new Vector3(5, 1, 0),
          new Quaternion().setFromAxisAngle(
            new Vector3(0.6, 0, 0.8),
            Math.PI / 4
          ),
          new Vector3(2, 3, 4)
        ).elements;
        // And again in a frame with no tick before it: the same two turns.
        for (let frame = 0; frame < 2; frame++) {
          const drawnRow = rowAt(mesh(), 1);
          for (let k = 0; k < 16; k++) {
            expect(drawnRow[k], `element ${k}`).toBeCloseTo(eighth[k]!, 5);
          }
          yield* app.frame(0.5);
        }
        // One that is not turned at all stays so.
        expect(rowAt(mesh(), 2).slice(0, 11)).toEqual([
          1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1,
        ]);
        // The opposite quaternion is the same turn: it does not swing round
        // to get there.
        yield* app.frame(1);
        const there = rowAt(mesh(), 1);
        yield* hand.set(rock, Rotation, {
          x: -quarter.x,
          y: -quarter.y,
          z: -quarter.z,
          w: -quarter.w,
        });
        yield* hand.set(rock, Scale, { x: 3, y: 5, z: 7 });
        yield* app.tick(1);
        for (const alpha of [0, 0.3, 0.5, 0.9, 1]) {
          yield* app.frame(alpha);
          const now = rowAt(mesh(), 1);
          for (let k = 0; k < 11; k++) {
            expect(now[k], `alpha ${alpha}, element ${k}`).toBeCloseTo(
              there[k]!,
              5
            );
          }
        }
      })
  );

  it.effect(
    "turns by the shorter way round and grows evenly, in the plane",
    () =>
      Effect.gen(function* () {
        const {
          app,
          flatMesh: mesh,
          hand,
        } = yield* play(
          App.define({ plugins, systems: [Slide, SmoothedFlat] })
        );
        const card = yield* hand.spawn(
          FlatRock,
          Flat.Position.of({ x: 0, y: 1 }),
          Flat.Rotation.of({ angle: 0.2 }),
          Flat.Scale.of({ x: 1, y: 1 })
        );
        yield* app.frame();
        yield* hand.set(card, Flat.Rotation, { angle: 1 });
        yield* hand.set(card, Flat.Scale, { x: 3, y: 5 });
        yield* app.tick(1);
        yield* app.frame(0.5);
        const half = new Matrix4().compose(
          new Vector3(5, 1, 0),
          new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 0.6),
          new Vector3(2, 3, 1)
        ).elements;
        for (let frame = 0; frame < 2; frame++) {
          const drawnRow = rowAt(mesh(), 1);
          for (let k = 0; k < 16; k++) {
            expect(drawnRow[k], `element ${k}`).toBeCloseTo(half[k]!, 5);
          }
          yield* app.frame(0.5);
        }
        // From a little past nothing to a little short of a whole turn is a
        // little way back, through nothing, not nearly all the way round.
        yield* app.frame(1);
        yield* hand.set(card, Flat.Rotation, { angle: 0.25 });
        yield* app.tick(1);
        yield* app.frame(1);
        yield* hand.set(card, Flat.Rotation, { angle: Math.PI * 2 - 0.25 });
        yield* app.tick(1);
        yield* app.frame(0.5);
        const through = rowAt(mesh(), 1);
        expect(through[0]! / 3).toBeCloseTo(1, 5);
        expect(through[1]! / 3).toBeCloseTo(0, 5);
        yield* app.frame(1);
        const end = rowAt(mesh(), 1);
        expect(end[0]! / 3).toBeCloseTo(Math.cos(0.25), 5);
        expect(end[1]! / 3).toBeCloseTo(-Math.sin(0.25), 5);
      })
  );

  it.effect(
    "agrees, over a long run of ticks and frames that do not line up, with a model of what was last drawn",
    () =>
      Effect.gen(function* () {
        const random = makeRandom(1612);
        const { app, flatMesh, hand, mesh, world } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed, SmoothedFlat] })
        );
        // Each entity at a height of its own, by which its instance is found.
        let heights = 0;
        const alive: {
          readonly entity: Entity;
          readonly y: number;
          readonly flat: boolean;
        }[] = [];
        /** Per entity: where it was coming from and going to when last drawn, and in which frame. */
        const model = new Map<
          Entity,
          { from: number; to: number; frame: number }
        >();
        const xOf = (one: (typeof alive)[number]): number =>
          one.flat
            ? world.get(one.entity, Flat.Position)!.x
            : world.get(one.entity, Position)!.x;
        for (let frame = 1; frame <= 300; frame++) {
          const ticks = random.int(4);
          for (let i = 0; i < ticks; i++) {
            yield* app.tick(1);
          }
          for (let step = 0; step < 3; step++) {
            const roll = random.int(6);
            const one = alive[random.int(alive.length)];
            if (roll < 2 || one === undefined) {
              const y = ++heights;
              const flat = random.next() < 0.5;
              const x = random.int(1000);
              alive.push({
                entity: flat
                  ? yield* hand.spawn(FlatRock, Flat.Position.of({ x, y }))
                  : yield* hand.spawn(Rock, Position.of({ x, y, z: 0 })),
                y,
                flat,
              });
            } else if (roll === 2) {
              yield* hand.despawn(one.entity);
              alive.splice(alive.indexOf(one), 1);
            } else if (roll === 3) {
              // Hidden for a while, or shown again.
              if (world.has(one.entity, Hidden)) {
                yield* hand.remove(one.entity, Hidden);
              } else {
                yield* hand.add(one.entity, Hidden);
              }
            }
          }
          const alpha = random.next();
          yield* app.frame(alpha);
          const shown = alive.filter((one) => !world.has(one.entity, Hidden));
          expect(mesh().count).toBe(shown.filter((one) => !one.flat).length);
          expect(flatMesh().count).toBe(shown.filter((one) => one.flat).length);
          for (const one of shown) {
            const x = xOf(one);
            const last = model.get(one.entity);
            let from = x;
            if (last !== undefined && last.frame === frame - 1) {
              from = ticks > 0 ? last.to : last.from;
            }
            model.set(one.entity, { from, to: x, frame });
            expect(
              xAt(one.flat ? flatMesh() : mesh(), one.y),
              `frame ${frame}`
            ).toBeCloseTo(from + (x - from) * alpha, 2);
          }
        }
        // More of them than the room it started with, and of both kinds.
        expect(heights).toBeGreaterThan(150);
        expect(alive.some((one) => one.flat)).toBe(true);
        expect(alive.some((one) => !one.flat)).toBe(true);
      })
  );

  it.effect(
    "blends two rotations of any length into a turn, drawn neither skewed nor sized by them",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Smoothed] })
        );
        const quarter = Transform3d.axisAngle(0.6, 0, 0.8, Math.PI / 2);
        const rock = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          Rotation.of({ x: 0, y: 0, z: 0, w: 3 }),
          Scale.of({ x: 2, y: 3, z: 4 })
        );
        const bare = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 2, z: 0 }),
          Rotation.of({ x: 0, y: 0, z: 0, w: 0.2 })
        );
        yield* app.frame();
        yield* hand.set(rock, Rotation, stretched(quarter, 3));
        yield* hand.set(bare, Rotation, stretched(quarter, 0.2));
        yield* app.tick(1);
        yield* app.frame(0.5);
        // Half of the quarter turn, at the size the entity has and no other.
        const turn = new Quaternion().setFromAxisAngle(
          new Vector3(0.6, 0, 0.8),
          Math.PI / 4
        );
        const eighth = new Matrix4().compose(
          new Vector3(5, 1, 0),
          turn,
          new Vector3(2, 3, 4)
        ).elements;
        const eighthBare = new Matrix4().compose(
          new Vector3(5, 2, 0),
          turn,
          new Vector3(1, 1, 1)
        ).elements;
        for (let k = 0; k < 16; k++) {
          expect(rowAt(mesh(), 1)[k], `element ${k}`).toBeCloseTo(
            eighth[k]!,
            5
          );
          expect(rowAt(mesh(), 2)[k], `element ${k}`).toBeCloseTo(
            eighthBare[k]!,
            5
          );
        }
        // From one length to another, it is still a turn about that axis:
        // each column is as long as the entity is large along it.
        yield* hand.set(bare, Rotation, stretched(quarter, 5));
        yield* hand.set(bare, Rotation, { x: 0, y: 0, z: 0, w: 5 });
        yield* hand.set(rock, Rotation, { x: 0, y: 0, z: 0, w: 0.1 });
        yield* app.tick(1);
        yield* app.frame(0.25);
        for (const [y, sizes] of [
          [1, [2, 3, 4]],
          [2, [1, 1, 1]],
        ] as const) {
          const row = rowAt(mesh(), y);
          for (let column = 0; column < 3; column++) {
            expect(
              Math.hypot(
                row[column * 4]!,
                row[column * 4 + 1]!,
                row[column * 4 + 2]!
              ),
              `height ${y}, column ${column}`
            ).toBeCloseTo(sizes[column]!, 5);
          }
          // The axis of the turn stays where it is.
          const axis = new Vector3(0.6, 0, 0.8).applyMatrix4(
            new Matrix4()
              .fromArray(row)
              .setPosition(0, 0, 0)
              .scale(new Vector3(1 / sizes[0], 1 / sizes[1], 1 / sizes[2]))
          );
          expect(axis.x).toBeCloseTo(0.6, 5);
          expect(axis.y).toBeCloseTo(0, 5);
          expect(axis.z).toBeCloseTo(0.8, 5);
        }
      })
  );

  it.effect("places an object of Three.objects the same way", () =>
    Effect.gen(function* () {
      const made = new Map<Entity, Object3D>();
      const ships = <const O extends Three.KindOptions["of"]>(
        name: string,
        of: O,
        transform: Three.TransformOf<O>
      ) =>
        Three.objects(
          Three.pool(name, {
            make: (entity) => {
              const object = new Group();
              object.position.z = 9;
              made.set(entity, object);
              return object;
            },
          }),
          { of, transform, smooth: true, snap: 200 }
        );
      const { app, hand } = yield* play(
        App.define({
          plugins,
          systems: [
            Slide,
            ships("th/SmoothShips", Ship, Transform3d),
            ships("th/SmoothCards", FlatShip, Transform2d),
          ],
        })
      );
      const ship = yield* hand.spawn(
        Ship,
        Position.of({ x: 0, y: 1, z: 2 }),
        Rotation.of({ x: 0, y: 0, z: 0, w: 1 }),
        Scale.of({ x: 1, y: 1, z: 1 })
      );
      const card = yield* hand.spawn(
        FlatShip,
        Flat.Position.of({ x: 0, y: 4 }),
        Flat.Rotation.of({ angle: 0.5 }),
        Flat.Scale.of({ x: 1, y: 1 })
      );
      yield* app.frame(0.5);
      expect(made.get(ship)!.position.toArray()).toEqual([0, 1, 2]);
      expect(made.get(card)!.position.toArray()).toEqual([0, 4, 9]);
      yield* hand.set(
        ship,
        Rotation,
        Transform3d.axisAngle(0, 0, 1, Math.PI / 2)
      );
      yield* hand.set(ship, Scale, { x: 3, y: 3, z: 3 });
      yield* hand.set(card, Flat.Rotation, { angle: 1.5 });
      yield* hand.set(card, Flat.Scale, { x: 5, y: 7 });
      yield* app.tick(1);
      yield* app.frame(0.5);
      expect(made.get(ship)!.position.toArray()).toEqual([5, 1, 2]);
      expect(made.get(ship)!.scale.toArray()).toEqual([2, 2, 2]);
      const half = new Quaternion().setFromAxisAngle(
        new Vector3(0, 0, 1),
        Math.PI / 4
      );
      expect(made.get(ship)!.quaternion.x).toBeCloseTo(half.x, 6);
      expect(made.get(ship)!.quaternion.y).toBeCloseTo(half.y, 6);
      expect(made.get(ship)!.quaternion.z).toBeCloseTo(half.z, 6);
      expect(made.get(ship)!.quaternion.w).toBeCloseTo(half.w, 6);
      expect(made.get(card)!.position.toArray()).toEqual([5, 4, 9]);
      expect(made.get(card)!.rotation.z).toBeCloseTo(1, 6);
      expect(made.get(card)!.scale.toArray()).toEqual([3, 4, 1]);
      // Too far to have gone in a tick: it is where it is.
      yield* hand.set(ship, Position, { x: 1000 });
      yield* app.tick(1);
      yield* app.frame(0.5);
      expect(made.get(ship)!.position.x).toBe(1010);
      expect(made.size).toBe(2);
      // Between two rotations of any length an object is turned, and its
      // quaternion is of length 1, as Three.js needs it.
      const quarter = Transform3d.axisAngle(0, 0, 1, Math.PI / 2);
      yield* hand.set(ship, Rotation, { x: 0, y: 0, z: 0, w: 6 });
      yield* app.tick(1);
      yield* app.frame(1);
      yield* hand.set(ship, Rotation, stretched(quarter, 6));
      yield* app.tick(1);
      yield* app.frame(0.5);
      expect(made.get(ship)!.quaternion.x).toBeCloseTo(half.x, 6);
      expect(made.get(ship)!.quaternion.y).toBeCloseTo(half.y, 6);
      expect(made.get(ship)!.quaternion.z).toBeCloseTo(half.z, 6);
      expect(made.get(ship)!.quaternion.w).toBeCloseTo(half.w, 6);
    })
  );

  it.effect(
    "is drawn where it is once a game that ticks when it is needed has come to rest",
    () =>
      Effect.gen(function* () {
        // A piece that goes ten along x when it is told to, and not otherwise.
        const Go = Action.define("th/Go");
        const renderer = makeRenderer();
        const made = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Smoothed],
              handlers: [
                Action.handler(Go, function* () {
                  (yield* Query.View(
                    Query.all(Position).pipe(Query.writes(Position))
                  )).each((position) => {
                    position.x += 10;
                  });
                }),
              ],
            })
          ),
          renderer
        );
        const { app, hand, mesh } = {
          app: made.app,
          hand: made.hand,
          mesh: () => meshOf(renderer.scene, "th/Smoothed"),
        };
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        const advance = Driver.fixedStep(app, { hz: 60, ticks: "whenNeeded" });
        for (let i = 0; i < 10; i++) {
          yield* advance(1 / 120);
        }
        // At rest, after the tick a new game runs.
        expect(app.time.tick).toBe(1);
        expect(xAt(mesh(), 1)).toBe(0);
        // Told to go: the tick runs in that frame, and it is on its way.
        yield* app.enqueue(Go);
        yield* advance(1 / 120);
        expect(app.time.tick).toBe(2);
        expect(xAt(mesh(), 1)).toBe(0);
        yield* advance(1 / 120);
        expect(xAt(mesh(), 1)).toBe(5);
        // The game comes to rest, and the piece is where the game has it: not
        // a tick behind, waiting for a tick that is not coming.
        for (let i = 0; i < 10; i++) {
          yield* advance(1 / 120);
        }
        expect(app.time.tick).toBe(3);
        expect(xAt(mesh(), 1)).toBe(10);
      })
  );

  it.effect(
    "is not done unless it is asked for: an entity is drawn where the last tick left it",
    () =>
      Effect.gen(function* () {
        const Plain = Three.instances(
          Three.batch("th/Smoothed", { geometry, material }),
          { of: Rock, transform: Transform3d }
        );
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Plain] })
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        yield* app.frame();
        yield* app.tick(1);
        for (const alpha of [0, 0.5, 0.99]) {
          yield* app.frame(alpha);
          expect(xAt(mesh(), 1)).toBe(10);
        }
      })
  );

  it.effect(
    "keeps the place before to itself: a game drawn between its ticks is the same game",
    () =>
      Effect.gen(function* () {
        const Rules = Plugin.make("th/SlideRules", {
          plugins: [Hand],
          systems: [Slide],
        });
        const Ships = Three.objects(
          Three.pool("th/SmoothShips", { make: () => new Object3D() }),
          { of: Ship, transform: Transform3d, smooth: true }
        );
        const Drawn = Plugin.make("th/SmoothDrawn", {
          plugins: [Three.plugin, Rules],
          systems: [Smoothed, SmoothedFlat, Ships],
        });
        const drawnGame = yield* start(
          App.make(App.define({ plugins: [Drawn] }), {
            hashEvery: 1,
            verifyFrames: true,
          }),
          makeRenderer()
        );
        const bareApp = yield* App.make(App.define({ plugins: [Rules] }), {
          hashEvery: 1,
        });
        const bare = {
          app: bareApp,
          world: yield* bareApp.read(World),
          hand: handOf(bareApp),
        };
        for (const { hand } of [drawnGame, bare]) {
          yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }), Rotation);
          yield* hand.spawn(
            FlatRock,
            Flat.Position.of({ x: 0, y: 2 }),
            Flat.Rotation
          );
          yield* hand.spawn(Ship, Position.of({ x: 0, y: 3, z: 0 }), Scale);
        }
        for (let tick = 0; tick < 40; tick++) {
          yield* drawnGame.app.tick(1);
          yield* drawnGame.app.frame(0.2);
          yield* drawnGame.app.frame(0.7);
          yield* bare.app.tick(1);
          expect(drawnGame.world.hash()).toBe(bare.world.hash());
        }
        expect(drawnGame.app.actionLog).toEqual(bare.app.actionLog);
        const saves = [
          yield* Effect.exit(Save.make(drawnGame.app)),
          yield* Effect.exit(Save.make(bare.app)),
        ].map((save) => (Exit.isSuccess(save) ? save.value : undefined));
        expect(saves[0]).toBeDefined();
        expect(saves[0]).toEqual(saves[1]);
      })
  );

  it.effect(
    "is where a camera of the game's own that follows it puts it, between every two ticks",
    () =>
      Effect.gen(function* () {
        const followed: number[] = [];
        const Follow = System.frame("th/Follow", function* () {
          const smooth = yield* Transform3d.smooth;
          (yield* Query.View(Query.all(Position).pipe(Query.with(Rock)))).each(
            (position, entity) => {
              followed.push(smooth.position(entity, position).x);
            }
          );
        });
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Slide, Follow, Smoothed] })
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        const drawn: number[] = [];
        yield* app.frame(0.5);
        drawn.push(xAt(mesh(), 1));
        for (let tick = 0; tick < 2; tick++) {
          yield* app.tick(1);
          for (const alpha of [0, 0.5, 1]) {
            yield* app.frame(alpha);
            drawn.push(xAt(mesh(), 1));
          }
        }
        expect(drawn).toEqual([0, 0, 5, 10, 10, 15, 20]);
        expect(followed).toEqual(drawn);
      })
  );
});

describe("a colour per instance", () => {
  const Flat = Transform2d;
  const painted = <const O extends Three.KindOptions["of"]>(
    name: string,
    of: O,
    transform: Three.TransformOf<O>
  ) =>
    Three.instances(
      Three.batch(name, { geometry, material, capacity: 4, color: true }),
      {
        of,
        transform,
        without: [Hidden],
        // The renderer's own numbers, handed over as they are: what these
        // tests follow is which instance has which.
        color: Color.Rgb,
      }
    );
  const Painted = painted("th/Painted", Rock, Transform3d);
  /** The same of a flat game's rocks. */
  const PaintedFlat = painted("th/PaintedFlat", FlatRock, Transform2d);
  const plugins = [Three.plugin, Hand] as const;
  /** A game whose rocks are painted, and the systems that draw them. */
  const play = Effect.fnUntraced(function* (
    game: App.Game<
      readonly System.System<never, Three.Needs, string, "frame">[],
      readonly [],
      typeof plugins
    > = App.define({ plugins, systems: [Painted] })
  ) {
    const renderer = makeRenderer();
    const { app, close, hand, world } = yield* start(App.make(game), renderer);
    return {
      app,
      close,
      hand,
      world,
      mesh: () => meshOf(renderer.scene, "th/Painted"),
      flatMesh: () => meshOf(renderer.scene, "th/PaintedFlat"),
    };
  });
  const paint = (r: number, g: number, b: number) =>
    Color.Rgb.of({ r, g, b, space: Color.Linear });
  /** A colour as a hex code writes it, which is converted. */
  const srgb = (r: number, g: number, b: number) =>
    Color.Rgb.of({ r, g, b, space: Color.Srgb });
  /** The colour of the instance that is drawn at this height. */
  const colorAt = (mesh: InstancedMesh, y: number): number[] => {
    for (let i = 0; i < mesh.count; i++) {
      if (Math.abs(mesh.instanceMatrix.array[i * 16 + 13]! - y) < 1e-4) {
        return Array.from(mesh.instanceColor!.array.subarray(i * 3, i * 3 + 3));
      }
    }
    throw new Error(`Nothing is drawn at height ${y}`);
  };

  it.effect(
    "is the colour its entity has, or white, for every kind of entity, beside the matrix of the same entity",
    () =>
      Effect.gen(function* () {
        const { app, flatMesh, hand, mesh, world } = yield* play(
          App.define({ plugins, systems: [Painted, PaintedFlat] })
        );
        const turn = Rotation.of(Transform3d.axisAngle(0, 1, 0, 1));
        const size = Scale.of({ x: 2, y: 2, z: 2 });
        const flatTurn = Flat.Rotation.of({ angle: 1 });
        const flatSize = Flat.Scale.of({ x: 2, y: 2 });
        const at = (y: number) => Position.of({ x: 0, y, z: 0 });
        const flat = (y: number) => Flat.Position.of({ x: 0, y });
        // One of each of the four of either transform, each of a colour of its own.
        const rocks = [
          yield* hand.spawn(Rock, at(1), paint(0.125, 0, 0)),
          yield* hand.spawn(Rock, at(2), size, paint(0.25, 0, 0)),
          yield* hand.spawn(Rock, at(3), turn, paint(0.375, 0, 0)),
          yield* hand.spawn(Rock, at(4), turn, size, paint(0.5, 0, 0)),
          yield* hand.spawn(FlatRock, flat(5), paint(0, 0.125, 0.75)),
          yield* hand.spawn(FlatRock, flat(6), flatSize, paint(0, 0.25, 0.75)),
          yield* hand.spawn(FlatRock, flat(7), flatTurn, paint(0, 0.375, 0.75)),
          yield* hand.spawn(
            FlatRock,
            flat(8),
            flatTurn,
            flatSize,
            paint(0, 0.5, 0.75)
          ),
        ];
        // Not painted, of every kind: drawn in the material's own colour.
        const bare = [
          yield* hand.spawn(Rock, at(9)),
          yield* hand.spawn(Rock, at(10), size),
          yield* hand.spawn(Rock, at(11), turn),
          yield* hand.spawn(Rock, at(12), turn, size),
          yield* hand.spawn(FlatRock, flat(13)),
          yield* hand.spawn(FlatRock, flat(14), flatSize),
          yield* hand.spawn(FlatRock, flat(15), flatTurn),
          yield* hand.spawn(FlatRock, flat(16), flatTurn, flatSize),
        ];
        // Painted and not a rock; and hidden.
        yield* hand.spawn(Ship, at(20), paint(1, 1, 1));
        yield* hand.spawn(Rock, Hidden, at(20), paint(1, 1, 1));
        yield* app.frame();
        expectDrawn(
          mesh(),
          world,
          [...rocks.slice(0, 4), ...bare.slice(0, 4)],
          Transform3d
        );
        expectDrawn(
          flatMesh(),
          world,
          [...rocks.slice(4), ...bare.slice(4)],
          Transform2d
        );
        for (let y = 1; y <= 4; y++) {
          expect(colorAt(mesh(), y)).toEqual([y / 8, 0, 0]);
        }
        for (let y = 5; y <= 8; y++) {
          expect(colorAt(flatMesh(), y)).toEqual([0, (y - 4) / 8, 0.75]);
        }
        for (let y = 9; y <= 12; y++) {
          expect(colorAt(mesh(), y)).toEqual([1, 1, 1]);
        }
        for (let y = 13; y <= 16; y++) {
          expect(colorAt(flatMesh(), y)).toEqual([1, 1, 1]);
        }
        // Three numbers an instance, in a buffer of its own that changes often.
        const colors = mesh().instanceColor!;
        expect(colors.itemSize).toBe(3);
        expect(colors.usage).toBe(mesh().instanceMatrix.usage);
        // It follows the entity: repainted, and gone.
        yield* hand.set(rocks[0]!, Color.Rgb, { r: 0, g: 1, b: 0.5 });
        yield* hand.despawn(rocks[1]!);
        // Painted, and no longer.
        yield* hand.add(bare[0]!, paint(0.5, 0.5, 0.5));
        yield* hand.remove(rocks[2]!, Color.Rgb);
        yield* app.frame();
        expect(mesh().count).toBe(7);
        expect(flatMesh().count).toBe(8);
        expect(colorAt(mesh(), 1)).toEqual([0, 1, 0.5]);
        expect(colorAt(mesh(), 3)).toEqual([1, 1, 1]);
        expect(colorAt(mesh(), 9)).toEqual([0.5, 0.5, 0.5]);
      })
  );

  it.effect(
    "keeps each colour with its instance while they come, go and change, and the room for them grows",
    () =>
      Effect.gen(function* () {
        const random = makeRandom(88);
        const { app, flatMesh, hand, mesh, world } = yield* play(
          App.define({ plugins, systems: [Painted, PaintedFlat] })
        );
        let heights = 0;
        const alive: {
          readonly entity: Entity;
          readonly y: number;
          readonly flat: boolean;
        }[] = [];
        /** How many times each kind's mesh let go of its buffers, to grow them. */
        const dropped = [0, 0];
        for (let frame = 0; frame < 120; frame++) {
          for (let step = 0; step < 6; step++) {
            const roll = random.int(8);
            const one = alive[random.int(alive.length)];
            if (roll < 4 || one === undefined) {
              const y = ++heights;
              const flat = random.next() < 0.5;
              const parts = [
                flat ? FlatRock : Rock,
                flat
                  ? Flat.Position.of({ x: random.int(50), y })
                  : Position.of({ x: random.int(50), y, z: 0 }),
                paint(random.next(), random.next(), random.next()),
              ] as ComponentInput[];
              if (random.next() < 0.3) {
                parts.push(
                  Scale.of({ x: 2, y: 2, z: 2 }),
                  Flat.Scale.of({ x: 2, y: 2 })
                );
              }
              alive.push({ entity: yield* hand.spawn(...parts), y, flat });
            } else if (roll === 4) {
              yield* hand.despawn(one.entity);
              alive.splice(alive.indexOf(one), 1);
            } else if (roll === 5) {
              yield* hand.set(one.entity, Color.Rgb, {
                r: random.next(),
                g: random.next(),
              });
            } else if (world.has(one.entity, Color.Rgb)) {
              // Unpainted for a while, and painted again.
              yield* hand.remove(one.entity, Color.Rgb);
            } else {
              yield* hand.add(one.entity, paint(random.next(), 0, 0));
            }
          }
          yield* app.frame();
          if (frame === 0) {
            for (const [k, kind] of [mesh(), flatMesh()].entries()) {
              kind.addEventListener("dispose", () => {
                dropped[k] = dropped[k]! + 1;
              });
            }
          }
          // Each in its colour, or white while it has none.
          expect(mesh().count).toBe(alive.filter((one) => !one.flat).length);
          expect(flatMesh().count).toBe(alive.filter((one) => one.flat).length);
          for (const one of alive) {
            const { b, g, r } = world.get(one.entity, Color.Rgb) ?? {
              r: 1,
              g: 1,
              b: 1,
            };
            expect(
              colorAt(one.flat ? flatMesh() : mesh(), one.y),
              `frame ${frame}`
            ).toEqual([r, g, b]);
          }
        }
        // Each started with room for four, and outgrew it several times over:
        // both buffers together, each time.
        for (const [k, kind] of [mesh(), flatMesh()].entries()) {
          expect(kind.count).toBeGreaterThan(32);
          expect(dropped[k]).toBeGreaterThanOrEqual(4);
          expect(kind.instanceColor!.array.length).toBe(
            (kind.instanceMatrix.array.length / 16) * 3
          );
        }
      })
  );

  it.effect(
    "tells the renderer to send the colours that are drawn and no more, each frame something is",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play();
        const rocks = yield* Effect.forEach([1, 2, 3], (y) =>
          hand.spawn(Rock, Position.of({ x: 0, y, z: 0 }), paint(1, 1, 1))
        );
        yield* app.frame();
        const colors = mesh().instanceColor!;
        expect(colors.updateRanges).toEqual([{ start: 0, count: 9 }]);
        const [range] = colors.updateRanges;
        const sent = colors.version;
        expect(sent).toBeGreaterThan(0);
        colors.clearUpdateRanges();
        yield* hand.despawn(rocks[0]!);
        yield* app.frame();
        expect(colors.updateRanges).toEqual([{ start: 0, count: 6 }]);
        expect(colors.updateRanges[0]).toBe(range);
        expect(colors.version).toBe(sent + 1);
        // A renderer that sent nothing in between is not told twice.
        yield* app.frame();
        expect(colors.updateRanges.length).toBe(1);
        // Nothing to draw: nothing to send.
        yield* hand.despawn(rocks[1]!);
        yield* hand.despawn(rocks[2]!);
        colors.clearUpdateRanges();
        const before = colors.version;
        yield* app.frame();
        expect(colors.updateRanges).toEqual([]);
        expect(colors.version).toBe(before);
        expect(mesh().instanceColor).toBe(colors);
      })
  );

  it.effect(
    "changes evenly between two ticks when the kind is drawn so, however far it changes",
    () =>
      Effect.gen(function* () {
        const Fading = Three.instances(
          Three.batch("th/Painted", { geometry, material, color: true }),
          {
            of: Rock,
            transform: Transform3d,
            color: Color.Rgb,
            smooth: true,
            // How far an entity may go: a colour is not a place, and is never too far.
            snap: 0.1,
          }
        );
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Fading] })
        );
        const rock = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          paint(0, 0.5, 1)
        );
        yield* app.frame(0.5);
        expect(colorAt(mesh(), 1)).toEqual([0, 0.5, 1]);
        yield* hand.set(rock, Color.Rgb, { r: 1, g: 0.5, b: 0 });
        yield* app.tick(1);
        yield* app.frame(0);
        expect(colorAt(mesh(), 1)).toEqual([0, 0.5, 1]);
        yield* app.frame(0.25);
        expect(colorAt(mesh(), 1)).toEqual([0.25, 0.5, 0.75]);
        yield* app.frame(1);
        expect(colorAt(mesh(), 1)).toEqual([1, 0.5, 0]);
      })
  );

  it.effect(
    "is a hex code's numbers in Color.Srgb, converted for the renderer as Three.js converts them",
    () =>
      Effect.gen(function* () {
        const Coded = Three.instances(
          Three.batch("th/Painted", { geometry, material, color: true }),
          { of: Rock, transform: Transform3d, color: Color.Rgb }
        );
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Coded] })
        );
        const codes = ["#ff6188", "#000000", "#ffffff", "#0a141e", "#7f8081"];
        // The same colours with no byte behind them, a little off each one.
        const between = [0.003, 0.0401, 0.0409, 0.2, 0.5173, 0.9999];
        for (const [i, code] of codes.entries()) {
          const hex = Number.parseInt(code.slice(1), 16);
          yield* hand.spawn(
            Rock,
            Position.of({ x: 0, y: i + 1, z: 0 }),
            srgb((hex >> 16) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255)
          );
        }
        for (const [i, c] of between.entries()) {
          // Of every kind of entity: the conversion is one, whatever the loop.
          yield* hand.spawn(
            Rock,
            Position.of({ x: 0, y: i + 11, z: 0 }),
            ...(i % 2 === 0 ? [] : [Rotation, Scale.of({ x: 1, y: 1, z: 1 })]),
            srgb(c, 1 - c, c)
          );
        }
        yield* app.frame();
        for (const [i, code] of codes.entries()) {
          // What Three.js itself holds of the code, in the space it works in.
          const { b, g, r } = new ThreeColor(code);
          const [ours, ourGreen, ourBlue] = colorAt(mesh(), i + 1);
          // A byte is at a step of the table: as exact as a float holds it.
          expect(ours).toBeCloseTo(r, 6);
          expect(ourGreen).toBeCloseTo(g, 6);
          expect(ourBlue).toBeCloseTo(b, 6);
        }
        // By hand, so that the test does not only agree with Three.js: the
        // middle grey of a screen is a fifth of the light, not a half.
        expect(colorAt(mesh(), 5)[0]).toBeCloseTo(0.2122, 3);
        for (const [i, c] of between.entries()) {
          const { b, g, r } = new ThreeColor().setRGB(
            c,
            1 - c,
            c,
            SRGBColorSpace
          );
          const [ours, ourGreen, ourBlue] = colorAt(mesh(), i + 11);
          // To a sixteenth of a byte, where the curve is steepest.
          expect(Math.abs(ours! - r)).toBeLessThan(3e-4);
          expect(Math.abs(ourGreen! - g)).toBeLessThan(3e-4);
          expect(Math.abs(ourBlue! - b)).toBeLessThan(3e-4);
        }
      })
  );

  it.effect(
    "takes every colour there is: any three numbers from 0 to 1, together",
    () =>
      Effect.gen(function* () {
        const Coded = Three.instances(
          Three.batch("th/Painted", { geometry, material, color: true }),
          { of: Rock, transform: Transform3d, color: Color.Rgb }
        );
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Coded] })
        );
        const random = makeRandom(20_261_117);
        const colours: (readonly [number, number, number])[] = [
          // One that a benchmark came across, and the corners.
          [
            0.358_980_268_239_975, 0.315_995_723_009_109_5,
            0.970_885_157_585_144,
          ],
          [1, 1, 1],
          [0, 0, 0],
          [1, 0, 1],
          [0.999, 0.501, 0.251],
        ];
        for (let i = 0; i < 3000; i++) {
          colours.push([random.next(), random.next(), random.next()]);
        }
        for (const [i, [r, g, b]] of colours.entries()) {
          yield* hand.spawn(
            Rock,
            Position.of({ x: 0, y: i + 1, z: 0 }),
            srgb(r, g, b)
          );
        }
        yield* app.frame();
        const drawnColours = mesh().instanceColor!.array;
        const heights = mesh().instanceMatrix.array;
        const want = new ThreeColor();
        for (let i = 0; i < colours.length; i++) {
          const [r, g, b] = colours[Math.round(heights[i * 16 + 13]!) - 1]!;
          want.setRGB(r, g, b, SRGBColorSpace);
          expect(Math.abs(drawnColours[i * 3]! - want.r)).toBeLessThan(3e-4);
          expect(Math.abs(drawnColours[i * 3 + 1]! - want.g)).toBeLessThan(
            3e-4
          );
          expect(Math.abs(drawnColours[i * 3 + 2]! - want.b)).toBeLessThan(
            3e-4
          );
        }
      })
  );

  it.effect(
    "draws a number below 0 in Color.Srgb as 0, and one over 1 as 1, as CSS does",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play();
        const given = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          srgb(0, 0, 0)
        );
        const clamped = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 2, z: 0 }),
          srgb(0, 0, 0)
        );
        // Each channel is clamped apart from the others.
        for (const [r, g, b, same] of [
          [255, 0, 0, [1, 0, 0]],
          [0, 97, 0, [0, 1, 0]],
          [0, 0, 1.00001, [0, 0, 1]],
          [-0.01, 0.5, 0.5, [0, 0.5, 0.5]],
          [0.5, -3, 0.5, [0.5, 0, 0.5]],
          [0.5, 0.5, -200, [0.5, 0.5, 0]],
          // Past what a 32-bit integer holds, which would wrap back into range.
          [1052689, 0.5, 0.5, [1, 0.5, 0.5]],
        ] as const) {
          yield* hand.set(given, Color.Rgb, { r, g, b });
          yield* hand.set(clamped, Color.Rgb, {
            r: same[0],
            g: same[1],
            b: same[2],
          });
          yield* app.frame();
          expect(colorAt(mesh(), 1)).toEqual(colorAt(mesh(), 2));
        }
      })
  );

  it.effect(
    "refuses a colour that is no number, as a division by zero leaves it",
    () =>
      Effect.gen(function* () {
        const Painting = Query.all(Color.Rgb).pipe(
          Query.with(Rock),
          Query.writes(Color.Rgb)
        );
        const Spoil = System.tick("th/Spoil", function* () {
          (yield* Query.View(Painting)).eachChunk((from, to, color) => {
            for (let i = from; i < to; i++) {
              color.r[i] = color.r[i]! / 0;
            }
          });
        });
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [
                Spoil,
                Three.instances(
                  Three.batch("th/Painted", {
                    geometry,
                    material,
                    color: true,
                  }),
                  { of: Rock, transform: Transform3d, color: Color.Rgb }
                ),
              ],
            })
          ),
          renderer
        );
        const rock = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          srgb(1, 1, 1)
        );
        for (const [r, spoilt] of [
          [0, Number.NaN],
          [1, Number.POSITIVE_INFINITY],
        ] as const) {
          yield* hand.set(rock, Color.Rgb, { r, g: 0.5, b: 0.5 });
          yield* app.tick(1);
          expect(yield* thrown(app.frame())).toThrow(
            `Three.instances("th/Painted") was given the colour (${spoilt}, 0.5, 0.5) by the entity of slot ${entityIndex(rock)}, generation ${entityGeneration(rock)}, which is no colour: each number of a colour in Color.Srgb is finite. One below 0 is drawn as 0 and one over 1 as 1, but NaN and an infinity, such as a division by zero leaves, have no colour to be drawn as.`
          );
        }
      })
  );

  it.effect(
    "takes any number in Color.Linear, the renderer's own, brighter than white or below black",
    () =>
      Effect.gen(function* () {
        const { app, hand, mesh } = yield* play();
        yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          paint(4, 0, -1)
        );
        yield* app.frame();
        expect(colorAt(mesh(), 1)).toEqual([4, 0, -1]);
      })
  );

  it.effect(
    "changes evenly between two ticks in the numbers the game has, and is converted then",
    () =>
      Effect.gen(function* () {
        const Fading = Three.instances(
          Three.batch("th/Painted", { geometry, material, color: true }),
          { of: Rock, transform: Transform3d, color: Color.Rgb, smooth: true }
        );
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Fading] })
        );
        const rock = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          srgb(0, 0.2, 1)
        );
        yield* app.frame(0.5);
        yield* hand.set(rock, Color.Rgb, { r: 1, g: 0.2, b: 0 });
        yield* app.tick(1);
        yield* app.frame(0.25);
        // A quarter of the way between the two codes, as a code.
        const there = new ThreeColor().setRGB(0.25, 0.2, 0.75, SRGBColorSpace);
        expect(colorAt(mesh(), 1)[0]).toBeCloseTo(there.r, 3);
        expect(colorAt(mesh(), 1)[1]).toBeCloseTo(there.g, 3);
        expect(colorAt(mesh(), 1)[2]).toBeCloseTo(there.b, 3);
        yield* app.frame(1);
        expect(colorAt(mesh(), 1)[0]).toBe(1);
        expect(colorAt(mesh(), 1)[2]).toBe(0);
      })
  );

  it.effect(
    "is not there unless it is asked for: the mesh has no colours, and an entity needs none to be drawn",
    () =>
      Effect.gen(function* () {
        const Plain = Three.instances(
          Three.batch("th/Painted", { geometry, material }),
          { of: Rock, transform: Transform3d }
        );
        const { app, hand, mesh } = yield* play(
          App.define({ plugins, systems: [Plain] })
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 1, z: 0 }));
        yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 2, z: 0 }),
          paint(1, 0, 0)
        );
        yield* app.frame();
        expect(mesh().count).toBe(2);
        expect(mesh().instanceColor).toBeNull();
      })
  );

  it.effect(
    "is arcadekit's one colour, drawn by each entity's own space: a component of the game's own does not compile as one",
    () =>
      Effect.gen(function* () {
        const base = { of: Rock, transform: Transform3d };
        const Colours = Three.batch("th/Colours", {
          geometry,
          material,
          color: true,
        });
        const Paint = Component.define("th/Paint", {
          r: Field.f32,
          g: Field.f32,
          b: Field.f32,
        });
        const Bytes = Component.define("th/Bytes", {
          r: Field.u8,
          g: Field.u8,
          b: Field.u8,
        });
        const Hue = Component.define("th/Hue", { degrees: Field.f32 });
        Three.instances(Colours, {
          ...base,
          name: "th/Own",
          // @ts-expect-error the game's own colour, of the same fields as Color.Rgb's
          color: Paint,
        });
        Three.instances(Colours, {
          ...base,
          name: "th/Bytes",
          // @ts-expect-error bytes are no colour of arcadekit's
          color: Bytes,
        });
        Three.instances(Colours, {
          ...base,
          name: "th/Hue",
          // @ts-expect-error a hue is one number, not three
          color: Hue,
        });
        // Nor does `colorSpace`: the space is each entity's colour's.
        Three.instances(Colours, {
          ...base,
          name: "th/Space",
          color: Color.Rgb,
          // @ts-expect-error the space is the colour's
          colorSpace: "srgb-linear",
        });
        // One kind draws each entity by the space of its own colour, and keeps a
        // linear one brighter than white.
        const { app, hand, mesh } = yield* play();
        const half = new ThreeColor().setRGB(0.5, 0.5, 0.5, SRGBColorSpace).r;
        yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 1, z: 0 }),
          srgb(1, 0.5, 0)
        );
        yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 2, z: 0 }),
          paint(4, 0.5, 0)
        );
        const turned = yield* hand.spawn(
          Rock,
          Position.of({ x: 0, y: 3, z: 0 }),
          paint(0, 0, 1)
        );
        yield* app.frame();
        expect(colorAt(mesh(), 1)[0]).toBe(1);
        expect(colorAt(mesh(), 1)[1]).toBeCloseTo(half, 6);
        expect(colorAt(mesh(), 2)).toEqual([4, 0.5, 0]);
        expect(colorAt(mesh(), 3)).toEqual([0, 0, 1]);
        // The same numbers in the other space are another colour.
        yield* hand.set(turned, Color.Rgb, { b: 0.5, space: Color.Srgb });
        yield* app.frame();
        expect(colorAt(mesh(), 3)[2]).toBeCloseTo(half, 6);
        // @ts-expect-error a space is Color.Srgb or Color.Linear
        yield* hand.set(turned, Color.Rgb, { space: 2 });
        expect(yield* thrown(app.frame())).toThrow(
          `Three.instances("th/Painted") was given the colour (0, 0, 0.5) by the entity of slot ${entityIndex(turned)}, generation ${entityGeneration(turned)}, which is no colour: its space is 2, and a colour's space is Color.Srgb (0) or Color.Linear (1).`
        );
      })
  );

  it.effect("goes with the mesh when the app's scope closes", () =>
    Effect.gen(function* () {
      const { app, close, hand, mesh } = yield* play();
      yield* hand.spawn(
        Rock,
        Position.of({ x: 0, y: 1, z: 0 }),
        paint(1, 1, 1)
      );
      yield* app.frame();
      const kept = mesh();
      let disposed = 0;
      kept.instanceColor!.addEventListener("dispose", () => {
        disposed++;
      });
      yield* close;
      expect(disposed).toBe(1);
      expect(kept.parent).toBeNull();
    })
  );
});

describe("Three.objects", () => {
  const made: { readonly object: Object3D; readonly entity: Entity }[] = [];
  const freed: { readonly object: Object3D; readonly entity: Entity }[] = [];
  /** Whether `make` gives the objects a turn and a size of its own. */
  let tilted = false;
  const Ships = Three.objects(
    Three.pool("th/Ships", {
      make: (entity) => {
        const object = new Group();
        if (tilted) {
          object.quaternion.set(0, 1, 0, 0);
          object.scale.set(2, 2, 2);
        }
        made.push({ object, entity });
        return object;
      },
      free: (object, entity) => {
        freed.push({ object, entity });
      },
    }),
    { of: Ship, transform: Transform3d, without: [Hidden] }
  );
  const Fleet = Plugin.make("th/Fleet", {
    plugins: [Three.plugin, Hand],
    systems: [Ships],
  });
  const fresh = Effect.fnUntraced(function* () {
    made.length = 0;
    freed.length = 0;
    tilted = false;
    const renderer = makeRenderer();
    return {
      renderer,
      ...(yield* start(App.make(App.define({ plugins: [Fleet] })), renderer)),
    };
  });
  const objectOf = (entity: Entity): Object3D | undefined =>
    made.findLast((one) => one.entity === entity)?.object;

  it.effect(
    "lets go of every object in a frame its system doesn't run, and makes them again when it runs",
    () =>
      Effect.gen(function* () {
        made.length = 0;
        freed.length = 0;
        tilted = false;
        const phase = { on: true };
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Ships.pipe(System.runIf(Effect.sync(() => phase.on)))],
            })
          ),
          renderer
        );
        const ship = yield* hand.spawn(Ship, Position.of({ x: 1, y: 0, z: 0 }));
        yield* app.frame();
        expect(made.map(({ entity }) => entity)).toEqual([ship]);
        expect(renderer.scene?.children).toEqual([made[0]!.object]);
        phase.on = false;
        yield* app.frame();
        expect(freed).toEqual([made[0]]);
        expect(renderer.scene?.children).toEqual([]);
        phase.on = true;
        yield* app.frame();
        expect(made.map(({ entity }) => entity)).toEqual([ship, ship]);
        expect(renderer.scene?.children).toEqual([made[1]!.object]);
        expect(made[1]!.object.position.x).toBe(1);
      })
  );

  it.effect(
    "turns an object by the turn a rotation of any length stands for, with a quaternion of length 1",
    () =>
      Effect.gen(function* () {
        const { app, hand } = yield* fresh();
        const quarter = Transform3d.axisAngle(0, 0, 1, Math.PI / 2);
        const long = yield* hand.spawn(
          Ship,
          Position.of({ x: 1, y: 0, z: 0 }),
          Rotation.of(stretched(quarter, 7)),
          Scale.of({ x: 2, y: 3, z: 4 })
        );
        const short = yield* hand.spawn(
          Ship,
          Position.of({ x: 2, y: 0, z: 0 }),
          Rotation.of(stretched(quarter, 0.001))
        );
        // All zeros is not turned at all.
        const still = yield* hand.spawn(
          Ship,
          Position.of({ x: 3, y: 0, z: 0 }),
          Rotation
        );
        yield* app.frame();
        for (const ship of [long, short]) {
          const object = objectOf(ship)!;
          expect(object.quaternion.length()).toBeCloseTo(1, 6);
          expect(object.quaternion.x).toBeCloseTo(0, 6);
          expect(object.quaternion.y).toBeCloseTo(0, 6);
          expect(object.quaternion.z).toBeCloseTo(Math.SQRT1_2, 6);
          expect(object.quaternion.w).toBeCloseTo(Math.SQRT1_2, 6);
        }
        expect(objectOf(still)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
        // So what Three.js draws of it is turned and sized, and not skewed.
        objectOf(long)!.updateMatrix();
        const wanted = [0, 2, 0, 0, -3, 0, 0, 0, 0, 0, 4, 0, 1, 0, 0, 1];
        for (let k = 0; k < 16; k++) {
          expect(
            objectOf(long)!.matrix.elements[k],
            `element ${k}`
          ).toBeCloseTo(wanted[k]!, 5);
        }
      })
  );

  it.effect(
    "makes one object per entity, once, adds it to the scene and puts it where the entity is",
    () =>
      Effect.gen(function* () {
        const { app, hand, renderer } = yield* fresh();
        const turn = Transform3d.axisAngle(0, 1, 0, 0.75);
        const plain = yield* hand.spawn(
          Ship,
          Position.of({ x: 1, y: 2, z: 3 })
        );
        const whole = yield* hand.spawn(
          Ship,
          Position.of({ x: -1, y: -2, z: -3 }),
          Rotation.of(turn),
          Scale.of({ x: 2, y: 3, z: 4 })
        );
        yield* hand.spawn(Rock, Position.of({ x: 9, y: 9, z: 9 }));
        // One that is turned and sized, and nowhere.
        yield* hand.remove(yield* hand.spawn(Ship, Rotation, Scale), Position);
        yield* app.frame();
        expect(
          made
            .map((one) => one.entity)
            .toSorted((a, b) => entityIndex(a) - entityIndex(b))
        ).toEqual([plain, whole]);
        expect(
          renderer.scene?.children.toSorted((a, b) => a.id - b.id)
        ).toEqual(
          made.map((one) => one.object).toSorted((a, b) => a.id - b.id)
        );
        expect(objectOf(plain)!.position.toArray()).toEqual([1, 2, 3]);
        expect(objectOf(plain)!.quaternion.toArray()).toEqual([0, 0, 0, 1]);
        expect(objectOf(plain)!.scale.toArray()).toEqual([1, 1, 1]);
        expect(objectOf(whole)!.position.toArray()).toEqual([-1, -2, -3]);
        expectTurned(objectOf(whole)!, turn);
        expect(objectOf(whole)!.scale.toArray()).toEqual([2, 3, 4]);
        // It moves with its entity, and is not made again.
        yield* hand.set(plain, Position, { x: 10, y: 20, z: 30 });
        yield* hand.set(whole, Scale, { x: 5, y: 5, z: 5 });
        yield* hand.set(whole, Rotation, { x: 0, y: 0, z: 1, w: 0 });
        yield* app.frame();
        expect(made.length).toBe(2);
        expect(freed).toEqual([]);
        expect(objectOf(plain)!.position.toArray()).toEqual([10, 20, 30]);
        expect(objectOf(whole)!.scale.toArray()).toEqual([5, 5, 5]);
        expect(objectOf(whole)!.quaternion.toArray()).toEqual([0, 0, 1, 0]);
      })
  );

  it.effect(
    "keeps the one object of an entity whose id is past what 32 bits hold",
    () =>
      Effect.gen(function* () {
        const { app, hand } = yield* fresh();
        // A slot given out 1,100 times: the next entity in it has such an id.
        for (let n = 0; n < 1100; n++) {
          yield* hand.despawn(yield* hand.spawn(Ship));
        }
        const ship = yield* hand.spawn(Ship, Position.of({ x: 1, y: 2, z: 3 }));
        expect(ship).toBeGreaterThan(2 ** 32);
        yield* app.frame();
        yield* hand.set(ship, Position, { x: 4, y: 5, z: 6 });
        yield* app.frame();
        yield* app.frame();
        // Made once, for this entity, and not again for every frame that
        // finds it.
        expect(made.map((one) => one.entity)).toEqual([ship]);
        expect(freed).toEqual([]);
        expect(objectOf(ship)!.position.toArray()).toEqual([4, 5, 6]);
      })
  );

  it.effect(
    "takes the object out and frees it when its entity is gone, or is no longer one of these",
    () =>
      Effect.gen(function* () {
        const { app, hand, renderer } = yield* fresh();
        const at = (x: number) => Position.of({ x, y: 0, z: 0 });
        const [gone, unmarked, hidden, nowhere, stays] = (yield* Effect.forEach(
          [1, 2, 3, 4, 5],
          (x) => hand.spawn(Ship, at(x))
        )) as [Entity, Entity, Entity, Entity, Entity];
        yield* app.frame();
        expect(made.length).toBe(5);
        const objects = new Map(made.map((one) => [one.entity, one.object]));
        yield* hand.despawn(gone);
        yield* hand.remove(unmarked, Ship);
        yield* hand.add(hidden, Hidden);
        yield* hand.remove(nowhere, Position);
        yield* app.frame();
        expect(
          freed
            .map((one) => one.entity)
            .toSorted((a, b) => entityIndex(a) - entityIndex(b))
        ).toEqual(
          [gone, unmarked, hidden, nowhere].toSorted(
            (a, b) => entityIndex(a) - entityIndex(b)
          )
        );
        for (const one of freed) {
          expect(one.object).toBe(objects.get(one.entity));
          expect(one.object.parent).toBeNull();
        }
        expect(renderer.scene?.children).toEqual([objects.get(stays)]);
        // Each was freed once.
        yield* app.frame();
        expect(freed.length).toBe(4);
        // One that is one of these again gets a new object.
        yield* hand.remove(hidden, Hidden);
        yield* app.frame();
        expect(made.length).toBe(6);
        expect(objectOf(hidden)).not.toBe(objects.get(hidden));
        expect(objectOf(hidden)!.position.x).toBe(3);
        expect(renderer.scene?.children.length).toBe(2);
      })
  );

  it.effect(
    "gives an entity that takes a despawned one's slot an object of its own",
    () =>
      Effect.gen(function* () {
        const { app, hand } = yield* fresh();
        const first = yield* hand.spawn(
          Ship,
          Position.of({ x: 1, y: 1, z: 1 }),
          Rotation.of({ x: 0, y: 0, z: 1, w: 0 }),
          Scale.of({ x: 3, y: 3, z: 3 })
        );
        yield* app.frame();
        const old = objectOf(first)!;
        yield* hand.despawn(first);
        tilted = true;
        const second = yield* hand.spawn(
          Ship,
          Position.of({ x: 2, y: 2, z: 2 })
        );
        // The same slot, and another entity.
        expect(entityIndex(second)).toBe(entityIndex(first));
        expect(second).not.toBe(first);
        yield* app.frame();
        expect(freed).toEqual([{ object: old, entity: first }]);
        expect(objectOf(second)).not.toBe(old);
        expect(objectOf(second)!.position.toArray()).toEqual([2, 2, 2]);
        // The new one was never turned or sized: what `make` gave it stands,
        // this frame and the next.
        yield* app.frame();
        expect(objectOf(second)!.quaternion.toArray()).toEqual([0, 1, 0, 0]);
        expect(objectOf(second)!.scale.toArray()).toEqual([2, 2, 2]);
        expect(old.parent).toBeNull();
        expect(objectOf(second)!.parent).not.toBeNull();
        expect(made.length).toBe(2);
      })
  );

  it.effect(
    "draws an entity that lost its rotation or its scale as one that never had one",
    () =>
      Effect.gen(function* () {
        const { app, hand } = yield* fresh();
        const ship = yield* hand.spawn(
          Ship,
          Position.of({ x: 0, y: 0, z: 0 }),
          Rotation.of({ x: 1, y: 0, z: 0, w: 0 }),
          Scale.of({ x: 3, y: 3, z: 3 })
        );
        yield* app.frame();
        const object = objectOf(ship)!;
        expect(object.quaternion.toArray()).toEqual([1, 0, 0, 0]);
        yield* hand.remove(ship, Rotation);
        yield* app.frame();
        expect(object.quaternion.toArray()).toEqual([0, 0, 0, 1]);
        expect(object.scale.toArray()).toEqual([3, 3, 3]);
        yield* hand.remove(ship, Scale);
        yield* app.frame();
        expect(object.scale.toArray()).toEqual([1, 1, 1]);
        // What the game itself then sets on the object is left alone.
        object.scale.set(7, 7, 7);
        object.quaternion.set(0, 1, 0, 0);
        yield* app.frame();
        expect(object.scale.toArray()).toEqual([7, 7, 7]);
        expect(object.quaternion.toArray()).toEqual([0, 1, 0, 0]);
        expect(made.length).toBe(1);
      })
  );

  it.effect(
    "keeps exactly one object for each entity that is one of these, whatever happens to them",
    () =>
      Effect.gen(function* () {
        const random = makeRandom(77);
        const { app, hand, renderer, world } = yield* fresh();
        const all: Entity[] = [];
        for (let frame = 0; frame < 150; frame++) {
          for (let step = 0; step < 8; step++) {
            const roll = random.int(10);
            const one = all[random.int(all.length)];
            if (roll < 3 || one === undefined) {
              const parts = [
                Position.of({
                  x: random.int(100),
                  y: random.int(100),
                  z: random.int(100),
                }),
              ] as ComponentInput[];
              if (random.next() < 0.8) {
                parts.push(Ship);
              }
              if (random.next() < 0.3) {
                const { w, x, y, z } = random.quaternion();
                parts.push(Rotation.of({ x, y, z, w }));
              }
              if (random.next() < 0.3) {
                parts.push(Scale.of({ x: 2, y: 2, z: 2 }));
              }
              all.push(yield* hand.spawn(...parts));
            } else if (roll === 3) {
              yield* hand.despawn(one);
              all.splice(all.indexOf(one), 1);
            } else if (roll === 4) {
              yield* hand.add(one, Hidden);
            } else if (roll === 5) {
              yield* hand.remove(one, Hidden);
            } else if (roll === 6) {
              yield* hand.remove(one, Ship);
            } else if (roll === 7) {
              yield* hand.add(one, Ship);
            } else if (roll === 8) {
              yield* hand.remove(one, Rotation);
            } else {
              yield* hand.add(
                one,
                Position.of({
                  x: random.int(100),
                  y: random.int(100),
                  z: random.int(100),
                })
              );
            }
          }
          yield* app.frame();
          const shown = all.filter(
            (one) => world.has(one, Ship) && !world.has(one, Hidden)
          );
          // What is in the scene is the objects made and not freed, one each.
          const kept = made.filter(
            (one) => !freed.some((other) => other.object === one.object)
          );
          expect(
            kept
              .map((one) => one.entity)
              .toSorted((a, b) => entityIndex(a) - entityIndex(b))
          ).toEqual(shown.toSorted((a, b) => entityIndex(a) - entityIndex(b)));
          expect(new Set(renderer.scene?.children)).toEqual(
            new Set(kept.map((one) => one.object))
          );
          for (const { entity, object } of kept) {
            const position = world.get(entity, Position)!;
            expect(object.position.toArray()).toEqual([
              position.x,
              position.y,
              position.z,
            ]);
            const rotation = world.get(entity, Rotation);
            expectTurned(object, rotation);
            const scale = world.get(entity, Scale);
            expect(object.scale.toArray()).toEqual(
              scale === undefined ? [1, 1, 1] : [scale.x, scale.y, scale.z]
            );
          }
        }
        expect(made.length).toBeGreaterThan(100);
        expect(freed.length).toBeGreaterThan(50);
        // No object was freed twice.
        expect(new Set(freed.map((one) => one.object)).size).toBe(freed.length);
      })
  );

  it.effect(
    "makes the objects of a loaded game on its first frame: none of them is in the save",
    () =>
      Effect.gen(function* () {
        const first = yield* fresh();
        const ship = yield* first.hand.spawn(
          Ship,
          Position.of({ x: 4, y: 5, z: 6 })
        );
        yield* first.app.frame();
        yield* first.app.tick(1 / 60);
        const hash = first.world.hash();
        const save = yield* Effect.exit(Save.make(first.app));
        if (Exit.isFailure(save)) {
          throw new Error("The game could not be saved");
        }
        made.length = 0;
        const renderer = makeRenderer();
        const { app, world } = yield* start(
          App.make(App.define({ plugins: [Fleet] }), { save: save.value }),
          renderer
        );
        expect(world.hash()).toBe(hash);
        expect(made).toEqual([]);
        yield* app.frame();
        expect(made.map((one) => one.entity)).toEqual([ship]);
        expect(objectOf(ship)!.position.toArray()).toEqual([4, 5, 6]);
        expect(renderer.scene?.children).toEqual([objectOf(ship)]);
      })
  );

  it.effect("frees every object it still has when the app's scope closes", () =>
    Effect.gen(function* () {
      const { app, close, hand, renderer } = yield* fresh();
      const ships = yield* Effect.forEach([1, 2, 3], (x) =>
        hand.spawn(Ship, Position.of({ x, y: 0, z: 0 }))
      );
      yield* app.frame();
      yield* hand.despawn(ships[0]!);
      yield* app.frame();
      expect(freed.length).toBe(1);
      yield* close;
      expect(
        freed
          .map((one) => one.entity)
          .toSorted((a, b) => entityIndex(a) - entityIndex(b))
      ).toEqual(ships.toSorted((a, b) => entityIndex(a) - entityIndex(b)));
      expect(renderer.scene?.children).toEqual([]);
    })
  );
});

describe("Three.plugin", () => {
  it.effect(
    "draws the scene once per frame, after everything that fills it, through the camera the game left it",
    () =>
      Effect.gen(function* () {
        const camera = new OrthographicCamera(-1, 1, 1, -1);
        const order: string[] = [];
        const Aim = System.frame("th/Aim", function* () {
          const three = yield* Three.Scene;
          order.push("aim");
          three.camera = camera;
          // Nothing said of when: what draws the scene is of a later stage.
        });
        const Ships = Three.objects(
          Three.pool("th/Flagships", {
            make: () => {
              order.push("make");
              return new Object3D();
            },
          }),
          { of: Ship, transform: Transform3d }
        );
        const renderer = makeRenderer();
        const layer = Three.layer({
          render(scene, seen) {
            order.push("render");
            renderer.render(scene, seen);
          },
        });
        // Listed after the plugin that draws, and still drawn before it does.
        const { app, hand } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Rocks, Ships, Aim],
            })
          ),
          { layer }
        );
        expect(app.frameOrder.at(-1)).toBe("arcadekit/three/Render");
        for (let i = 0; i < 3; i++) {
          yield* hand.spawn(Rock, Position.of({ x: i, y: 0, z: 0 }));
        }
        yield* hand.spawn(Ship, Position.of({ x: 0, y: 0, z: 0 }));
        // Nothing is drawn by a tick.
        yield* app.tick(1 / 60);
        expect(renderer.frames).toBe(0);
        yield* app.frame();
        expect(order).toEqual(["make", "aim", "render"]);
        expect(renderer.frames).toBe(1);
        expect(renderer.camera).toBe(camera);
        // The instances were counted before the scene was drawn.
        expect(renderer.counts).toEqual([3]);
        yield* app.frame(0.5);
        yield* app.frame(0.9);
        expect(renderer.frames).toBe(3);
      })
  );

  it.effect(
    "gives a scene with a perspective camera ten units back, for a plugin that depends on it to set up",
    () =>
      Effect.gen(function* () {
        let seen: Three.SceneShape | undefined;
        const light = new Object3D();
        const Stage = Plugin.make("th/Stage", {
          plugins: [Three.plugin, Hand],
          layer: Layer.effectDiscard(
            Effect.map(Three.Scene, (three) => {
              seen = three;
              three.scene.add(light);
            })
          ),
        });
        const renderer = makeRenderer();
        const { app } = yield* start(
          App.make(App.define({ plugins: [Stage] })),
          renderer
        );
        expect(seen?.camera).toBeInstanceOf(PerspectiveCamera);
        expect(seen?.camera.position.toArray()).toEqual([0, 0, 10]);
        yield* app.frame();
        expect(renderer.scene).toBe(seen?.scene);
        expect(renderer.camera).toBe(seen?.camera);
        expect(renderer.scene?.children).toEqual([light]);
      })
  );

  it.effect(
    "leaves the game as it found it: a game that is drawn is the same game as one that is not",
    () =>
      Effect.gen(function* () {
        const Spin = System.tick("th/Spin", function* () {
          const { delta, tick } = yield* Time;
          const commands = yield* Commands.spawns(
            Rock,
            Position,
            Ship,
            Rotation
          );
          (yield* Query.View(
            Query.all(Position).pipe(Query.writes(Position))
          )).each((position) => {
            position.x += delta * 3;
          });
          if (tick % 7 === 0) {
            commands.spawn(Rock, Position.of({ x: tick, y: 0, z: 0 }));
            commands.spawn(
              Ship,
              Position.of({ x: 0, y: tick, z: 0 }),
              Rotation
            );
          }
        });
        const Rules = Plugin.make("th/SpinRules", {
          systems: [Spin],
        });
        const Flagships = Three.objects(
          Three.pool("th/Flagships", { make: () => new Object3D() }),
          { of: Ship, transform: Transform3d }
        );
        const Drawn = Plugin.make("th/Drawn", {
          plugins: [Three.plugin, Rules],
          systems: [Rocks, Flagships],
        });
        const renderer = makeRenderer();
        // Checked after every system of every frame.
        const { app: drawnGame, world: drawnWorld } = yield* start(
          App.make(App.define({ plugins: [Drawn] }), {
            seed: 3,
            hashEvery: 1,
            verifyFrames: true,
          }),
          renderer
        );
        const bare = yield* App.make(App.define({ plugins: [Rules] }), {
          seed: 3,
          hashEvery: 1,
        });
        const bareWorld = yield* bare.read(World);
        for (let tick = 0; tick < 60; tick++) {
          yield* drawnGame.tick(1 / 60);
          yield* drawnGame.frame(0.3);
          yield* drawnGame.frame(0.8);
          yield* bare.tick(1 / 60);
          expect(drawnWorld.hash()).toBe(bareWorld.hash());
        }
        expect(drawnGame.actionLog).toEqual(bare.actionLog);
        expect(renderer.counts).toEqual([8]);
        expect(renderer.frames).toBe(120);
      })
  );

  it.effect(
    "keeps the last frame on the canvas while a frame system holds it, and renders once more when the canvas's size changes",
    () =>
      Effect.gen(function* () {
        let holding = false;
        let ran = 0;
        const Hold = System.frame("th/Hold", function* () {
          ran++;
          (yield* Three.Scene).hold = holding;
        });
        const renderer = Three.makeRecorder({ width: 800, height: 400 });
        const app = yield* App.make(
          App.define({ plugins: [Three.plugin], systems: [Hold] })
        ).pipe(Effect.provide(Three.layer(renderer)));
        const frames = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            yield* app.frame();
          }
          return renderer.rendered.length;
        });
        expect(yield* frames(1)).toBe(1);
        holding = true;
        expect(yield* frames(3)).toBe(1);
        // The frame's own systems still run.
        expect(ran).toBe(4);
        // A canvas of another size is drawn again, once.
        renderer.canvas.width = 600;
        expect(yield* frames(3)).toBe(2);
        renderer.canvas.height = 300;
        expect(yield* frames(1)).toBe(3);
        holding = false;
        expect(yield* frames(2)).toBe(5);
      })
  );

  it.effect(
    "renders the first frame of an app held from the start, and holds it",
    () =>
      Effect.gen(function* () {
        const Hold = System.frame("th/Hold", function* () {
          (yield* Three.Scene).hold = true;
        });
        const renderer = Three.makeRecorder();
        const app = yield* App.make(
          App.define({ plugins: [Three.plugin], systems: [Hold] })
        ).pipe(Effect.provide(Three.layer(renderer)));
        yield* app.frame();
        yield* app.frame();
        expect(renderer.rendered.length).toBe(1);
      })
  );

  it("does not compile without a renderer", () => {
    const made = App.make(App.define({ plugins: [Look] }));
    // Three.Renderer is still needed, and nothing else.
    expectTypeOf(made).not.toExtend<Effect.Effect<unknown, never, never>>();
    expectTypeOf(made.pipe(Effect.provide(makeRenderer().layer))).toExtend<
      Effect.Effect<unknown, never, never>
    >();
  });
});

describe("Three.layerRenderer", () => {
  /** As much of a Three.js renderer as the layer uses, noting what it is asked. */
  const makeStandIn = (size: {
    clientWidth?: number;
    clientHeight?: number;
  }) => {
    const asked: string[] = [];
    return {
      asked,
      domElement: size,
      setPixelRatio(ratio: number) {
        asked.push(`ratio ${ratio}`);
      },
      setSize(width: number, height: number, updateStyle?: boolean) {
        asked.push(`size ${width}x${height} ${updateStyle}`);
      },
      render(_scene: Scene, camera: Camera) {
        asked.push(`render ${(camera as PerspectiveCamera).aspect}`);
      },
      dispose() {
        asked.push("dispose");
      },
    };
  };
  const use = Effect.fnUntraced(function* (
    standIn: ReturnType<typeof makeStandIn>,
    options?: Three.FitOptions & {
      readonly draw?: (renderer: ReturnType<typeof makeStandIn>) => Three.Draw;
    }
  ) {
    const scope = Scope.makeUnsafe();
    let makes = 0;
    // Built into a scope of the test's, as a program's layers are built
    // into the program's.
    const renderer = Context.get(
      yield* Layer.build(
        Three.layerRenderer(() => {
          makes++;
          return standIn;
        }, options)
      ).pipe(Scope.provide(scope)),
      Three.Renderer
    );
    return {
      renderer,
      makes: () => makes,
      close: Scope.close(scope, Exit.void),
    };
  });
  const scene = new Object3D() as Scene;

  it.effect(
    "fits the picture to the size the canvas has on the page, when that changes, and a perspective camera with it",
    () =>
      Effect.gen(function* () {
        const size = { clientWidth: 800, clientHeight: 400 };
        const standIn = makeStandIn(size);
        const { makes, renderer } = yield* use(standIn, { pixelRatio: 2 });
        expect(makes()).toBe(1);
        const camera = new PerspectiveCamera(50, 1, 0.1, 100);
        let projected = 0;
        const project = camera.updateProjectionMatrix.bind(camera);
        camera.updateProjectionMatrix = () => {
          projected++;
          project();
        };
        renderer.render(scene, camera);
        // Without touching the canvas's style: the page decides its size.
        expect(standIn.asked).toEqual([
          "ratio 2",
          "size 800x400 false",
          "render 2",
        ]);
        expect(projected).toBe(1);
        // The same size again costs a comparison.
        renderer.render(scene, camera);
        renderer.render(scene, camera);
        expect(standIn.asked.slice(3)).toEqual(["render 2", "render 2"]);
        expect(projected).toBe(1);
        size.clientHeight = 200;
        renderer.render(scene, camera);
        expect(standIn.asked.slice(5)).toEqual([
          "ratio 2",
          "size 800x200 false",
          "render 4",
        ]);
        expect(projected).toBe(2);
        // A camera the game swapped in is fitted too, with nothing resized.
        const other = new PerspectiveCamera(50, 1, 0.1, 100);
        renderer.render(scene, other);
        expect(standIn.asked.slice(8)).toEqual(["render 4"]);
        expect(other.aspect).toBe(4);
        // One of another kind is the game's to fit.
        const flat = new OrthographicCamera(-1, 1, 1, -1);
        renderer.render(scene, flat);
        expect(flat.left).toBe(-1);
        expect(standIn.asked.length).toBe(10);
      })
  );

  it.effect(
    "takes the page's own pixel ratio, up to 2, unless it is given one",
    () =>
      Effect.gen(function* () {
        const standIn = makeStandIn({ clientWidth: 100, clientHeight: 100 });
        const { renderer } = yield* use(standIn);
        const camera = new PerspectiveCamera();
        const page = globalThis as { devicePixelRatio?: number };
        try {
          renderer.render(scene, camera);
          expect(standIn.asked[0]).toBe("ratio 1");
          page.devicePixelRatio = 1.5;
          renderer.render(scene, camera);
          expect(standIn.asked.slice(3, 5)).toEqual([
            "ratio 1.5",
            "size 100x100 false",
          ]);
          page.devicePixelRatio = 3;
          renderer.render(scene, camera);
          expect(standIn.asked.slice(6, 8)).toEqual([
            "ratio 2",
            "size 100x100 false",
          ]);
        } finally {
          delete page.devicePixelRatio;
        }
      })
  );

  it.effect(
    "fits nothing when told not to, or when the canvas has no size on a page",
    () =>
      Effect.gen(function* () {
        const camera = new PerspectiveCamera(50, 1.25, 0.1, 100);
        const told = makeStandIn({ clientWidth: 800, clientHeight: 400 });
        (yield* use(told, { fit: false })).renderer.render(scene, camera);
        expect(told.asked).toEqual(["render 1.25"]);
        for (const size of [
          {},
          { clientWidth: 0, clientHeight: 0 },
          { clientWidth: 300, clientHeight: 0 },
        ]) {
          const standIn = makeStandIn(size);
          (yield* use(standIn)).renderer.render(scene, camera);
          expect(standIn.asked).toEqual(["render 1.25"]);
        }
      })
  );

  it.effect(
    "disposes of the renderer when the scope it was provided to closes, and not before",
    () =>
      Effect.gen(function* () {
        const standIn = makeStandIn({});
        const { close, renderer } = yield* use(standIn);
        renderer.render(scene, new PerspectiveCamera());
        expect(standIn.asked).not.toContain("dispose");
        yield* close;
        expect(standIn.asked.at(-1)).toBe("dispose");
        expect(standIn.asked.filter((one) => one === "dispose").length).toBe(1);
      })
  );

  it.effect(
    "gives the WebGL context back after disposing of the renderer, when the renderer can",
    () =>
      Effect.gen(function* () {
        const standIn = {
          ...makeStandIn({}),
          forceContextLoss() {
            standIn.asked.push("forceContextLoss");
          },
        };
        const { close, renderer } = yield* use(standIn);
        renderer.render(scene, new PerspectiveCamera());
        expect(standIn.asked).not.toContain("forceContextLoss");
        yield* close;
        expect(standIn.asked.slice(-2)).toEqual([
          "dispose",
          "forceContextLoss",
        ]);
      })
  );

  it.effect(
    "draws each frame through what draw made of the renderer, once, and tells it each size the renderer is fitted to",
    () =>
      Effect.gen(function* () {
        const size = { clientWidth: 800, clientHeight: 400 };
        const standIn = makeStandIn(size);
        const given: unknown[] = [];
        const { renderer } = yield* use(standIn, {
          pixelRatio: 2,
          draw: (made) => {
            given.push(made);
            return {
              render(_scene, camera) {
                standIn.asked.push(
                  `draw ${(camera as PerspectiveCamera).aspect}`
                );
              },
              setSize(width, height, ratio) {
                standIn.asked.push(`draw size ${width}x${height} ${ratio}`);
              },
            };
          },
        });
        expect(given).toEqual([standIn]);
        const camera = new PerspectiveCamera();
        renderer.render(scene, camera);
        renderer.render(scene, camera);
        size.clientWidth = 400;
        renderer.render(scene, camera);
        // The renderer's own render is never asked for.
        expect(standIn.asked).toEqual([
          "ratio 2",
          "size 800x400 false",
          "draw size 800x400 2",
          "draw 2",
          "draw 2",
          "ratio 2",
          "size 400x400 false",
          "draw size 400x400 2",
          "draw 1",
        ]);
        expect(given.length).toBe(1);
      })
  );

  it.effect(
    "lets go of what draw made, then of the renderer, then of its WebGL context, when the scope closes",
    () =>
      Effect.gen(function* () {
        const standIn = {
          ...makeStandIn({}),
          forceContextLoss() {
            standIn.asked.push("forceContextLoss");
          },
        };
        const { close, renderer } = yield* use(standIn, {
          draw: () => ({
            render() {
              standIn.asked.push("draw");
            },
            dispose() {
              standIn.asked.push("draw dispose");
            },
          }),
        });
        renderer.render(scene, new PerspectiveCamera());
        expect(standIn.asked).toEqual(["draw"]);
        yield* close;
        expect(standIn.asked).toEqual([
          "draw",
          "draw dispose",
          "dispose",
          "forceContextLoss",
        ]);
      })
  );
});

describe("the geometries and materials a system draws with", () => {
  const disposals = (
    ...things: readonly {
      addEventListener: (type: "dispose", listener: () => void) => void;
    }[]
  ) => {
    const seen: number[] = [];
    things.forEach((thing, i) =>
      thing.addEventListener("dispose", () => seen.push(i))
    );
    return seen;
  };

  it.effect(
    "is disposed of once, when the last system that draws with it lets go",
    () =>
      Effect.gen(function* () {
        const shared = new BoxGeometry(1, 1, 1);
        const own = new MeshBasicMaterial();
        const other = new MeshBasicMaterial();
        const Rocks = Plugin.make("th/Rocks", {
          plugins: [Three.plugin, Hand],
          systems: [
            Three.instances(
              Three.batch("th/Boulders", { geometry: shared, material: own }),
              { of: Rock, transform: Transform3d }
            ),
            Three.instances(
              Three.batch("th/Pebbles", { geometry: shared, material: other }),
              { of: Rock, transform: Transform3d }
            ),
          ],
        });
        const renderer = makeRenderer();
        const { app, close, hand } = yield* start(
          App.make(App.define({ plugins: [Rocks] })),
          renderer
        );
        yield* hand.spawn(Rock, Position.of({ x: 0, y: 0, z: 0 }));
        yield* app.frame();
        const seen = disposals(shared, own, other);
        yield* close;
        expect(seen.toSorted((a, b) => a - b)).toEqual([0, 1, 2]);
      })
  );

  it.effect(
    "is, for Three.objects, whatever make built, unless free disposed of it already",
    () =>
      Effect.gen(function* () {
        const hull = new BoxGeometry(1, 1, 1);
        const paints: MeshBasicMaterial[] = [];
        const Ships = Plugin.make("th/Fleet", {
          plugins: [Three.plugin, Hand],
          systems: [
            Three.objects(
              Three.pool("th/Fleet", {
                make: () => {
                  const paint = new MeshBasicMaterial();
                  paints.push(paint);
                  const group = new Group();
                  group.add(new Mesh(hull, paint));
                  return group;
                },
                // Each ship's own paint goes with it; the hull is shared.
                free: (group) => {
                  for (const part of group.children) {
                    if (part instanceof Mesh) {
                      (part.material as MeshBasicMaterial).dispose();
                    }
                  }
                },
              }),
              { of: Ship, transform: Transform3d }
            ),
          ],
        });
        const renderer = makeRenderer();
        const { app, close, hand } = yield* start(
          App.make(App.define({ plugins: [Ships] })),
          renderer
        );
        const first = yield* hand.spawn(
          Ship,
          Position.of({ x: 0, y: 0, z: 0 })
        );
        yield* hand.spawn(Ship, Position.of({ x: 1, y: 0, z: 0 }));
        yield* app.frame();
        const seen = disposals(hull, ...paints);
        yield* hand.despawn(first);
        yield* app.frame();
        expect(seen).toEqual([1]);
        yield* close;
        expect(seen.toSorted((a, b) => a - b)).toEqual([0, 1, 2]);
      })
  );
});

describe("Three.batch", () => {
  /** Where every rock of these tests faces. */
  const hero = new Vector3(2, 0, -3);
  const up = new Vector3(0, 1, 0);
  const at = new Vector3();
  const sized = new Vector3();
  const matrix = new Matrix4();
  /** The rocks of a game's own system, in a batch with room for two, so that it doubles. */
  const Faced = Three.batch("th/Faced", { geometry, material, capacity: 2 });
  const Facing = Query.all(Position, Query.maybe(Size)).pipe(Query.with(Rock));
  /**
   * Each rock faces the hero, its z axis toward it, and is as large as its
   * `Size` says, or 1 without one.
   */
  const Face = System.frame("th/Face", function* () {
    const out = yield* Faced;
    (yield* Query.View(Facing)).eachChunk((start, end, position, size) => {
      const offset = out.add(start, end);
      for (let i = start; i < end; i++) {
        at.set(position.x[i]!, position.y[i]!, position.z[i]!);
        const by = size === undefined ? 1 : size.by[i]!;
        matrix.lookAt(hero, at, up);
        matrix.scale(sized.setScalar(by)).setPosition(at);
        matrix.toArray(out.matrices, (offset + i) * 16);
      }
    });
  });

  /**
   * Checks that a mesh draws exactly these rocks as `Face` places them: each
   * where it is, its z axis toward the hero as long as its size, and its
   * other two axes as long. Found by where each is drawn.
   */
  const expectFaced = (
    mesh: InstancedMesh,
    world: ReadingWorld,
    rocks: readonly Entity[]
  ): void => {
    expect(mesh.count).toBe(rocks.length);
    const rows = rowsOf(mesh);
    for (const rock of rocks) {
      const { x, y, z } = world.get(rock, Position)!;
      const by = world.get(rock, Size)?.by ?? 1;
      const row = rows.find(
        (one) =>
          Math.abs(one[12]! - x) < 1e-5 &&
          Math.abs(one[13]! - y) < 1e-5 &&
          Math.abs(one[14]! - z) < 1e-5
      );
      expect(row, `the rock at ${x}, ${y}, ${z}`).toBeDefined();
      const toward = hero
        .clone()
        .sub(new Vector3(x, y, z))
        .normalize();
      expect(row!.slice(8, 11)).toEqual(
        [toward.x * by, toward.y * by, toward.z * by].map((one) =>
          expect.closeTo(one, 5)
        )
      );
      expect(new Vector3().fromArray(row!, 0).length()).toBeCloseTo(by, 5);
      expect(new Vector3().fromArray(row!, 4).length()).toBeCloseTo(by, 5);
      expect([row![3], row![7], row![11], row![15]]).toEqual([0, 0, 0, 1]);
    }
  };

  it.effect(
    "draws each instance as the game's system placed it, from components of the game's own, across tables and as its room doubles, until its entity is despawned",
    () =>
      Effect.gen(function* () {
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Face] })
          ),
          renderer
        );
        const rocks = [
          yield* hand.spawn(Rock, Position.of({ x: 2, y: 0, z: 0 })),
          yield* hand.spawn(
            Rock,
            Position.of({ x: -4, y: 1, z: 5 }),
            Size.of({ by: 3 })
          ),
          yield* hand.spawn(
            Rock,
            Position.of({ x: 7, y: -2, z: 1 }),
            Size.of({ by: 0.5 }),
            Heavy
          ),
          // Its turn is the game's to read, and the game's system reads none.
          yield* hand.spawn(
            Rock,
            Position.of({ x: 0, y: 6, z: 0 }),
            Rotation.of(Transform3d.axisAngle(1, 0, 0, 2)),
            Scale.of({ x: 9, y: 9, z: 9 })
          ),
        ];
        // Not rocks.
        yield* hand.spawn(Ship, Position.of({ x: 5, y: 5, z: 5 }), Size);
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Faced");
        expectFaced(mesh, world, rocks);
        // Room for two was asked for, and four were drawn.
        expect(mesh.instanceMatrix.array.length).toBe(4 * 16);
        expect(mesh.geometry).toBe(geometry);
        // One by hand: the rock straight in front of the hero faces it along
        // -z, at the size of 1 it has without a Size.
        expect(rowsOf(mesh)).toContainEqual([
          -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 2, 0, 0, 1,
        ]);

        yield* hand.despawn(rocks[1]!);
        yield* app.frame();
        expectFaced(mesh, world, [rocks[0]!, rocks[2]!, rocks[3]!]);

        // A Size given later is read on the next frame.
        yield* hand.add(rocks[0]!, Size.of({ by: 2 }));
        yield* app.frame();
        expectFaced(mesh, world, [rocks[0]!, rocks[2]!, rocks[3]!]);
      })
  );

  it.effect(
    "gives each instance the colour the game's system gives it, in the renderer's numbers, and reads no Color.Rgb of its own",
    () =>
      Effect.gen(function* () {
        const red = new ThreeColor(1, 0, 0);
        const white = new ThreeColor(1, 1, 1);
        const Flashing = Three.batch("th/Flashing", {
          geometry,
          material,
          color: true,
        });
        // White while Heavy, as if just struck, and red otherwise.
        const Flash = System.frame("th/Flash", function* () {
          const out = yield* Flashing;
          (yield* Query.View(
            Query.all(Position, Query.maybe(Heavy)).pipe(Query.with(Rock))
          )).eachChunk((start, end, position, struck) => {
            const offset = out.add(start, end);
            for (let i = start; i < end; i++) {
              matrix
                .makeTranslation(position.x[i]!, position.y[i]!, position.z[i]!)
                .toArray(out.matrices, (offset + i) * 16);
              (struck === undefined ? red : white).toArray(
                out.colors,
                (offset + i) * 3
              );
            }
          });
        });
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Flash] })
          ),
          renderer
        );
        yield* hand.spawn(Rock, Position.of({ x: 1, y: 0, z: 0 }));
        yield* hand.spawn(Rock, Position.of({ x: 2, y: 0, z: 0 }), Heavy);
        yield* hand.spawn(
          Rock,
          Position.of({ x: 3, y: 0, z: 0 }),
          Color.Rgb.of({ r: 0, g: 0, b: 1, space: Color.Linear })
        );
        yield* app.frame();
        const drawn = meshOf(renderer.scene, "th/Flashing");
        expect(drawn.count).toBe(3);
        const colorOf = (x: number): number[] => {
          const instance = rowsOf(drawn).findIndex((row) => row[12] === x);
          return Array.from(
            drawn.instanceColor!.array.subarray(instance * 3, instance * 3 + 3)
          );
        };
        expect(colorOf(1)).toEqual([1, 0, 0]);
        expect(colorOf(2)).toEqual([1, 1, 1]);
        expect(colorOf(3)).toEqual([1, 0, 0]);
        expect(drawn.instanceColor!.updateRanges).toEqual([
          { start: 0, count: 9 },
        ]);
      })
  );

  it.effect(
    "draws in a frame what every system added to it in that frame, in one mesh, and nothing when none added",
    () =>
      Effect.gen(function* () {
        const Both = Three.batch("th/Both", { geometry, material });
        const on = { rocks: true, ships: true };
        const filling = (name: string, of: ComponentDef) =>
          System.frame(name, function* () {
            const out = yield* Both;
            (yield* Query.View(
              Query.all(Position).pipe(Query.with(of))
            )).eachChunk((start, end, position) => {
              const offset = out.add(start, end);
              for (let i = start; i < end; i++) {
                matrix
                  .makeTranslation(position.x[i]!, 0, 0)
                  .toArray(out.matrices, (offset + i) * 16);
              }
            });
          });
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [
                filling("th/FillRocks", Rock).pipe(
                  System.runIf(Effect.sync(() => on.rocks))
                ),
                filling("th/FillShips", Ship).pipe(
                  System.runIf(Effect.sync(() => on.ships))
                ),
              ],
            })
          ),
          renderer
        );
        for (const x of [1, 2]) {
          yield* hand.spawn(Rock, Position.of({ x, y: 0, z: 0 }));
        }
        yield* hand.spawn(Ship, Position.of({ x: 3, y: 0, z: 0 }));
        const xsOf = (mesh: InstancedMesh) =>
          rowsOf(mesh)
            .map((row) => row[12]!)
            .toSorted((a, b) => a - b);
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Both");
        expect(xsOf(mesh)).toEqual([1, 2, 3]);
        expect(renderer.counts).toEqual([3]);
        on.rocks = false;
        yield* app.frame();
        expect(xsOf(mesh)).toEqual([3]);
        on.ships = false;
        yield* app.frame();
        // Still in the scene, drawing nothing.
        expect(renderer.counts).toEqual([0]);
        on.rocks = true;
        yield* app.frame();
        expect(xsOf(mesh)).toEqual([1, 2]);
      })
  );

  it.effect(
    "draws what is no entity, with attributes of each instance's own on a geometry of its own that holds the look's, and lets go of only its own",
    () =>
      Effect.gen(function* () {
        const look = new BoxGeometry(1, 1, 1);
        const Sparks = Three.batch("th/Sparks", {
          geometry: look,
          material,
          capacity: 2,
          attributes: { fade: 1, tint: 3 },
        });
        // The sparks in flight are the test's, and no entity.
        let flying = 3;
        const DrawSparks = System.frame("th/DrawSparks", function* () {
          const out = yield* Sparks;
          expectTypeOf(out.attributes.fade).toEqualTypeOf<Float32Array>();
          const offset = out.add(0, flying);
          for (let k = 0; k < flying; k++) {
            matrix
              .makeTranslation(k, 0, 0)
              .toArray(out.matrices, (offset + k) * 16);
            out.attributes.fade[offset + k] = (k + 1) / 10;
            out.attributes.tint.set([k, k, k], (offset + k) * 3);
          }
        });
        const renderer = makeRenderer();
        const { app, close } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin], systems: [DrawSparks] })
          ),
          renderer
        );
        /** What each geometry disposed of still held then: the buffers the renderer deletes. */
        const deleted: string[][] = [];
        const watch = (one: BufferGeometry) =>
          one.addEventListener("dispose", () => {
            deleted.push([
              ...(one.index === null ? [] : ["index"]),
              ...Object.keys(one.attributes),
            ]);
          });
        yield* app.frame();
        const mesh = meshOf(renderer.scene, "th/Sparks");
        const own = mesh.geometry;
        watch(own);
        watch(look);
        expect(own).not.toBe(look);
        // The look's parts, the very objects, so the GPU holds them once.
        expect(own.index).toBe(look.index);
        for (const part of Object.keys(look.attributes)) {
          expect(own.getAttribute(part)).toBe(look.getAttribute(part));
        }
        expect(Object.keys(look.attributes)).not.toContain("fade");
        const fade = own.getAttribute("fade") as InstancedBufferAttribute;
        expect(fade).toBeInstanceOf(InstancedBufferAttribute);
        expect(fade.itemSize).toBe(1);
        expect(Array.from(fade.array.subarray(0, 3))).toEqual(
          [0.1, 0.2, 0.3].map((one) => expect.closeTo(one, 6))
        );
        expect(
          Array.from(own.getAttribute("tint").array.subarray(0, 9))
        ).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
        expect(fade.updateRanges).toEqual([{ start: 0, count: 3 }]);
        // The room doubled once, to four, on the first frame, before the
        // test watched: a fifth doubles it again, to eight, onto a new
        // geometry of its own, and the old one goes with its own buffers only.
        flying = 5;
        yield* app.frame();
        expect(mesh.geometry).not.toBe(own);
        expect(deleted).toEqual([["fade", "tint"]]);
        expect(mesh.geometry.getAttribute("fade").array.length).toBe(8);
        expect(mesh.geometry.getAttribute("position")).toBe(
          look.getAttribute("position")
        );
        expect(mesh.count).toBe(5);
        watch(mesh.geometry);
        deleted.length = 0;
        yield* close;
        // Its own geometry with its own buffers, then the look, which only
        // it drew with.
        expect(deleted).toEqual([
          ["fade", "tint"],
          ["index", ...Object.keys(look.attributes)],
        ]);
      })
  );

  it.effect(
    "refuses an attribute of each instance's own that is named as one of its geometry's",
    () =>
      Effect.gen(function* () {
        const Shadowed = Three.batch("th/Shadowed", {
          geometry,
          material,
          attributes: { normal: 3 },
        });
        const Use = System.frame("th/Use", function* () {
          yield* Shadowed;
        });
        const { app } = yield* start(
          App.make(App.define({ plugins: [Three.plugin], systems: [Use] })),
          makeRenderer()
        );
        const exit = yield* Effect.exit(app.frame());
        expect(Exit.isFailure(exit)).toBe(true);
        expect(
          Cause.pretty((exit as Exit.Failure<unknown, unknown>).cause)
        ).toMatch(/The batch "th\/Shadowed" has an attribute "normal"/u);
      })
  );

  it.effect("is each app's own: two apps of one game fill two meshes", () =>
    Effect.gen(function* () {
      const game = App.define({
        plugins: [Three.plugin, Hand],
        systems: [Face],
      });
      const first = makeRenderer();
      const second = makeRenderer();
      const one = yield* start(App.make(game), first);
      const two = yield* start(App.make(game), second);
      yield* one.hand.spawn(Rock, Position.of({ x: 1, y: 0, z: 0 }));
      for (const x of [1, 2, 3]) {
        yield* two.hand.spawn(Rock, Position.of({ x, y: 0, z: 0 }));
      }
      yield* one.app.frame();
      yield* two.app.frame();
      const ones = meshOf(first.scene, "th/Faced");
      const twos = meshOf(second.scene, "th/Faced");
      expect(ones).not.toBe(twos);
      expect([ones.count, twos.count]).toEqual([1, 3]);
    })
  );

  it("is yielded as the batch this frame sees, with an array of each attribute it names, by a system that requires the scene", () => {
    const kinds = (): void => {
      const Typed = Three.batch("th/Typed", {
        geometry,
        material,
        attributes: { fade: 1, tint: 3 },
      });
      const Use = System.frame("th/Use", function* () {
        const out = yield* Typed;
        expectTypeOf(out).toEqualTypeOf<
          Three.BatchFrame<{ readonly fade: 1; readonly tint: 3 }>
        >();
        expectTypeOf(out.attributes.tint).toEqualTypeOf<Float32Array>();
        // @ts-expect-error it has no attribute of that name
        void out.attributes.flash;
        expectTypeOf(out.add(0, 1)).toBeNumber();
      });
      expectTypeOf<Requires<typeof Use>>().toEqualTypeOf<Three.Scene>();
      expectTypeOf(
        Three.batch("th/Plain", { geometry, material })
      ).toEqualTypeOf<Three.Batch<{}>>();
    };
    void kinds;
  });
});

describe("Three.pool", () => {
  /** Leans every ship a quarter further each tick, and slides it ten along x. */
  const Tilt = System.tick("th/Tilt", function* () {
    (yield* Query.View(Query.all(Lean).pipe(Query.writes(Lean)))).each(
      (lean) => {
        lean.angle += 0.25;
      }
    );
    (yield* Query.View(
      Query.all(Position).pipe(Query.with(Ship), Query.writes(Position))
    )).each((position) => {
      position.x += 10;
    });
  });
  /** A pool of ships, and what it was asked to make and to free. */
  const ships = () => {
    const objects = new Map<Entity, Object3D>();
    const freed: Entity[] = [];
    const Ships = Three.pool("th/Ships", {
      make: (entity) => {
        const object = new Group();
        objects.set(entity, object);
        return object;
      },
      free: (_object, entity) => {
        freed.push(entity);
      },
    });
    return { objects, freed, Ships };
  };
  const Drawn = Query.all(Position, Query.maybe(Lean)).pipe(
    Query.with(Ship),
    Query.without(Hidden)
  );

  it.effect(
    "keeps an object per entity that a system of the game's own claims and sets from the entity's components each frame, and lets it go when no system claims it",
    () =>
      Effect.gen(function* () {
        const { freed, objects, Ships } = ships();
        /** Each call of the game's code that leans a ship: whose object, and where it was. */
        const leaned: { readonly entity: Entity; readonly x: number }[] = [];
        const LeanShips = System.frame("th/LeanShips", function* () {
          const pool = yield* Ships;
          (yield* Query.View(Drawn)).eachChunk(
            (start, end, position, lean, entities) => {
              const claimed = pool.claim(start, end, entities);
              for (let i = start; i < end; i++) {
                claimed[i]!.position.set(
                  position.x[i]!,
                  position.y[i]!,
                  position.z[i]!
                );
                if (lean !== undefined) {
                  claimed[i]!.rotation.z = lean.angle[i]!;
                  leaned.push({
                    entity: entities[i]!,
                    x: claimed[i]!.position.x,
                  });
                }
              }
            }
          );
        });
        const renderer = makeRenderer();
        const { app, hand } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Tilt, LeanShips],
            })
          ),
          renderer
        );
        const tilted = yield* hand.spawn(
          Ship,
          Position.of({ x: 1, y: 0, z: 0 }),
          Lean.of({ angle: 0.5 })
        );
        // Drawn, and not leaning: it has no Lean.
        const upright = yield* hand.spawn(
          Ship,
          Position.of({ x: 2, y: 0, z: 0 })
        );
        const hidden = yield* hand.spawn(
          Ship,
          Hidden,
          Position.of({ x: 3, y: 0, z: 0 }),
          Lean.of({ angle: 1 })
        );
        yield* app.frame();
        expect(leaned).toEqual([{ entity: tilted, x: 1 }]);
        expect(objects.get(tilted)!.rotation.z).toBe(0.5);
        expect(objects.get(upright)!.rotation.z).toBe(0);
        expect(objects.has(hidden)).toBe(false);
        expect(renderer.scene?.children).toHaveLength(2);
        // A tick changes the lean, which the next frame shows, where the
        // object has moved to.
        leaned.length = 0;
        yield* app.tick(1 / 60);
        expect(objects.get(tilted)!.rotation.z).toBe(0.5);
        yield* app.frame();
        expect(leaned).toEqual([{ entity: tilted, x: 11 }]);
        expect(objects.get(tilted)!.rotation.z).toBe(0.75);
        // Despawned, its object is let go: no system claimed it.
        leaned.length = 0;
        yield* hand.despawn(tilted);
        yield* app.frame();
        expect(leaned).toEqual([]);
        expect(freed).toEqual([tilted]);
        expect(renderer.scene?.children).toEqual([objects.get(upright)]);
      })
  );

  it.effect(
    "places an object where its entity is drawn between two ticks, and blends a component of the game's own with Smooth.of",
    () =>
      Effect.gen(function* () {
        const { objects, Ships } = ships();
        const SmoothLean = Smooth.of(Lean);
        const LeanShips = System.frame("th/LeanShips", function* () {
          const pool = yield* Ships;
          const smooth = yield* Transform3d.smooth;
          const leaning = yield* SmoothLean;
          (yield* Query.View(
            Query.all(Position, Lean).pipe(Query.with(Ship))
          )).eachChunk((start, end, position, lean, entities) => {
            const claimed = pool.claim(start, end, entities);
            const { x, y, z } = smooth.positions(
              start,
              end,
              position,
              entities
            );
            const { angle } = leaning.values(start, end, lean, entities);
            for (let i = start; i < end; i++) {
              claimed[i]!.position.set(x[i]!, y[i]!, z[i]!);
              claimed[i]!.rotation.z = angle[i]!;
            }
          });
        });
        const { app, hand } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Tilt, LeanShips],
            })
          ),
          makeRenderer()
        );
        const ship = yield* hand.spawn(
          Ship,
          Position.of({ x: 0, y: 0, z: 0 }),
          Lean.of({ angle: 0 })
        );
        yield* app.frame();
        yield* app.tick(1);
        yield* app.frame(0.5);
        // Halfway along, and leaning halfway.
        expect(objects.get(ship)!.position.x).toBe(5);
        expect(objects.get(ship)!.rotation.z).toBe(0.125);
      })
  );

  it.effect(
    "finds an entity's object with of, for a system listed after the one that claims, and gives an entity in a reused slot an object of its own",
    () =>
      Effect.gen(function* () {
        const { freed, objects, Ships } = ships();
        const Place = System.frame("th/Place", function* () {
          const pool = yield* Ships;
          (yield* Query.View(Drawn)).eachChunk(
            (start, end, position, _lean, entities) => {
              const claimed = pool.claim(start, end, entities);
              for (let i = start; i < end; i++) {
                claimed[i]!.position.x = position.x[i]!;
              }
            }
          );
        });
        const found: (Object3D | undefined)[] = [];
        const Heavies = Query.all().pipe(Query.with(Ship, Heavy));
        const Sink = System.frame("th/Sink", function* () {
          const pool = yield* Ships;
          (yield* Query.View(Heavies)).each((entity) => {
            const object = pool.of(entity);
            found.push(object);
            if (object !== undefined) {
              object.position.y = -1;
            }
          });
        });
        const { app, hand } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Place, Sink],
            })
          ),
          makeRenderer()
        );
        const first = yield* hand.spawn(
          Ship,
          Heavy,
          Position.of({ x: 1, y: 0, z: 0 })
        );
        yield* app.frame();
        expect(found).toEqual([objects.get(first)]);
        expect(objects.get(first)!.position.toArray()).toEqual([1, -1, 0]);
        // A hidden ship is claimed by no system, so its object goes, and of
        // finds none.
        yield* hand.add(first, Hidden);
        yield* app.frame();
        yield* app.frame();
        expect(freed).toEqual([first]);
        expect(found.at(-1)).toBeUndefined();
        yield* hand.despawn(first);
        const second = yield* hand.spawn(
          Ship,
          Position.of({ x: 2, y: 0, z: 0 })
        );
        expect(entityIndex(second)).toBe(entityIndex(first));
        yield* app.frame();
        expect(objects.get(second)).not.toBe(objects.get(first));
        expect(objects.get(second)!.position.x).toBe(2);
      })
  );

  it("is yielded as the pool this frame sees, by a system that requires the scene", () => {
    const kinds = (): void => {
      const Typed = Three.pool("th/Typed", { make: () => new Group() });
      const Use = System.frame("th/Use", function* () {
        const pool = yield* Typed;
        expectTypeOf(pool).toEqualTypeOf<Three.PoolFrame<Group>>();
        expectTypeOf<ReturnType<typeof pool.claim>>().toEqualTypeOf<
          ReadonlyArray<Group>
        >();
        expectTypeOf<ReturnType<typeof pool.of>>().toEqualTypeOf<
          Group | undefined
        >();
      });
      expectTypeOf<Requires<typeof Use>>().toEqualTypeOf<Three.Scene>();
    };
    void kinds;
  });
});

describe("a preset that takes a handle", () => {
  it.effect(
    "is named after its handle, or as it is told, so that two presets fill one batch, in one mesh",
    () =>
      Effect.gen(function* () {
        const Both = Three.batch("th/Both", { geometry, material });
        const Rocky = Three.instances(Both, {
          of: Rock,
          transform: Transform3d,
        });
        const Shippy = Three.instances(Both, {
          of: Ship,
          transform: Transform3d,
          name: "th/BothShips",
        });
        expect([Rocky.name, Shippy.name]).toEqual(["th/Both", "th/BothShips"]);
        const renderer = makeRenderer();
        const { app, hand, world } = yield* start(
          App.make(
            App.define({
              plugins: [Three.plugin, Hand],
              systems: [Rocky, Shippy],
            })
          ),
          renderer
        );
        const drawn = [
          yield* hand.spawn(Rock, Position.of({ x: 1, y: 0, z: 0 })),
          yield* hand.spawn(Ship, Position.of({ x: 2, y: 0, z: 0 })),
          yield* hand.spawn(
            Ship,
            Position.of({ x: 3, y: 0, z: 0 }),
            Scale.of({ x: 2, y: 2, z: 2 })
          ),
        ];
        yield* app.frame();
        expect(renderer.counts).toEqual([3]);
        expectDrawn(
          meshOf(renderer.scene, "th/Both"),
          world,
          drawn,
          Transform3d
        );
      })
  );

  it.effect(
    "fails its first frame with what to do, when it colours each instance and its batch has no colour",
    () =>
      Effect.gen(function* () {
        const Plain = Three.batch("th/Uncoloured", { geometry, material });
        const Painting = Three.instances(Plain, {
          of: Rock,
          transform: Transform3d,
          color: Color.Rgb,
        });
        const { app } = yield* start(
          App.make(
            App.define({ plugins: [Three.plugin, Hand], systems: [Painting] })
          ),
          makeRenderer()
        );
        const exit = yield* Effect.exit(app.frame());
        expect(Exit.isFailure(exit)).toBe(true);
        expect(
          Cause.pretty((exit as Exit.Failure<unknown, unknown>).cause)
        ).toMatch(/Make the batch with color: true/u);
      })
  );

  it("requires what its handle requires: the app's assets for one built from a bundle", () => {
    const kinds = (): void => {
      const Forest = Assets.bundle("th/Forest", {
        notes: Assets.text("/notes.txt"),
      });
      const Plain = Three.instances(
        Three.batch("th/Plain", { geometry, material }),
        {
          of: Rock,
          transform: Transform3d,
        }
      );
      const Bundled = Three.instances(
        Three.batch("th/Bundled", {
          from: Forest,
          look: () => ({ geometry, material }),
        }),
        { of: Rock, transform: Transform3d }
      );
      const Pooled = Three.objects(
        Three.pool("th/Pooled", { from: Forest, make: () => new Group() }),
        { of: Ship, transform: Transform3d }
      );
      expectTypeOf<Requires<typeof Plain>>().toEqualTypeOf<Three.Needs>();
      expectTypeOf<Requires<typeof Bundled>>().toEqualTypeOf<
        Three.Needs | Assets.Store
      >();
      expectTypeOf<Requires<typeof Pooled>>().toEqualTypeOf<
        Three.Needs | Assets.Store
      >();
    };
    void kinds;
  });
});

describe("Three.dispose", () => {
  it("takes a tree a game made out of its parent, and disposes of what it is drawn with, each once", () => {
    const scene = new Group();
    const hull = new BoxGeometry(1, 1, 1);
    const fin = new BoxGeometry(1, 1, 1);
    const paint = new MeshStandardMaterial({ map: new DataTexture() });
    const stripes = new MeshBasicMaterial();
    const glow = new ShaderMaterial({
      uniforms: { picture: { value: new DataTexture() } },
    });
    const ship = new Group();
    const wing = new Group();
    // Two parts share the hull, the paint and the paint's picture.
    ship.add(new Mesh(hull, paint), wing);
    wing.add(new Mesh(hull, [paint, stripes]), new Mesh(fin, glow));
    paint.normalMap = paint.map;
    scene.add(ship);
    const spies = [
      hull,
      fin,
      paint,
      stripes,
      glow,
      paint.map!,
      glow.uniforms.picture!.value as DataTexture,
    ].map((one) => vi.spyOn(one, "dispose"));

    Three.dispose(ship);

    expect(scene.children).toEqual([]);
    expect(ship.parent).toBeNull();
    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([
      1, 1, 1, 1, 1, 1, 1,
    ]);
  });

  it("disposes of an object in no scene, and of nothing beside it", () => {
    const geometry = new BoxGeometry(1, 1, 1);
    const material = new MeshBasicMaterial();
    const other = new MeshBasicMaterial();
    const spies = [geometry, material, other].map((one) =>
      vi.spyOn(one, "dispose")
    );

    Three.dispose(new Mesh(geometry, material));

    expect(spies.map((spy) => spy.mock.calls.length)).toEqual([1, 1, 0]);
  });
});

describe("a kind of a transform the game defines", () => {
  /** Where an enemy is, in the 64-bit floats its rules were tuned at. */
  const Place = Transform3d.define("th/Place", { precision: "f64" });
  /** Where a flat game's piece is, so too. */
  const FlatPlace = Transform2d.define("th/FlatPlace", { precision: "f64" });
  const Enemy = Component.tag("th/Enemy", { requires: [Place.Position] });
  const Piece = Component.tag("th/Piece", { requires: [FlatPlace.Position] });
  const Enemies = Query.all(Place.Position).pipe(Query.with(Enemy));

  /** A plugin whose setup spawns these entities, each of these components. */
  const spawning = (...entities: readonly (readonly ComponentInput[])[]) =>
    Plugin.make("th/Spawned", {
      setup: Effect.gen(function* () {
        const defs = new Set(
          entities.flat().map((part) => ("def" in part ? part.def : part))
        );
        const commands = yield* Commands.spawns(...defs);
        for (const parts of entities) {
          commands.spawn(...parts);
        }
      }),
    });

  /** The matrix Three.js composes for a place of 64-bit floats, as a mesh of 32-bit floats holds it. */
  const composed = (
    position: { x: number; y: number; z: number },
    rotation: { x: number; y: number; z: number; w: number },
    scale: { x: number; y: number; z: number }
  ): number[] =>
    Array.from(
      new Float32Array(
        new Matrix4().compose(
          new Vector3(position.x, position.y, position.z),
          turnOf(rotation),
          new Vector3(scale.x, scale.y, scale.z)
        ).elements
      )
    );

  it("takes a transform the game defines, whose Position its kind requires, and no other", () => {
    const make = () => new Object3D();
    const kinds = (): void => {
      Three.instances(Three.batch("th/Enemies", { geometry, material }), {
        of: Enemy,
        transform: Place,
      });
      Three.objects(Three.pool("th/EnemyObjects", { make }), {
        of: Enemy,
        transform: Place,
      });
      Three.instances(Three.batch("th/Pieces", { geometry, material }), {
        of: Piece,
        transform: FlatPlace,
      });
      Three.instances(Three.batch("th/ModuleEnemies", { geometry, material }), {
        of: Enemy,
        // @ts-expect-error an enemy requires the Position of Place, not the module's
        transform: Transform3d,
      });
      Three.objects(Three.pool("th/PlacedRocks", { make }), {
        of: Rock,
        // @ts-expect-error a rock requires the module's Position, not Place's
        transform: Place,
      });
      Three.instances(Three.batch("th/SolidPieces", { geometry, material }), {
        of: Piece,
        // @ts-expect-error a piece requires the Position of FlatPlace
        transform: Place,
      });
      Three.instances(Three.batch("th/Spliced", { geometry, material }), {
        of: Enemy,
        // @ts-expect-error a transform's parts are its own: no other's Rotation
        transform: { ...Place, Rotation: Transform3d.Rotation },
      });
      const tied = <const O extends Three.KindOptions["of"]>(
        of: O,
        transform: Three.TransformOf<O>
      ) =>
        Three.instances(Three.batch("th/Tied", { geometry, material }), {
          of,
          transform,
        });
      tied(Enemy, Place);
      tied([Enemy, Rock], Place);
      tied([Enemy, Rock], Transform3d);
      // @ts-expect-error nor in a helper
      tied(Enemy, Transform3d);
    };
    void kinds;
    expect(
      Three.instances(Three.batch("th/Named", { geometry, material }), {
        of: Enemy,
        transform: Place,
      }).name
    ).toBe("th/Named");
  });

  it.effect(
    "draws an instance at its transform's place, whatever its precision, as Three.js composes it",
    () =>
      Effect.gen(function* () {
        // Each number one that 32 bits round.
        const at = { x: 0.1, y: 1000.00001, z: -0.7 };
        const turn = Transform3d.axisAngle(0.3, 1, 0.1, 0.7);
        const size = { x: 1.1, y: 0.3, z: 2.2 };
        const renderer = makeRenderer();
        const { app } = yield* start(
          App.make(
            App.define({
              plugins: [
                Three.plugin,
                spawning(
                  [Enemy, Place.Position.of(at)],
                  [
                    Enemy,
                    Place.Position.of({ ...at, z: 3 }),
                    Place.Rotation.of(turn),
                    Place.Scale.of(size),
                  ]
                ),
              ],
              systems: [
                Three.instances(
                  Three.batch("th/Enemies", { geometry, material }),
                  { of: Enemy, transform: Place }
                ),
              ],
            })
          ),
          renderer
        );
        yield* app.frame();
        const rows = byPlace(rowsOf(meshOf(renderer.scene, "th/Enemies")));
        // A place alone, each number rounded once, as a mesh holds it.
        expect(rows[0]).toEqual([
          1,
          0,
          0,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          1,
          0,
          Math.fround(at.x),
          Math.fround(at.y),
          Math.fround(at.z),
          1,
        ]);
        expect(rows[1]).toEqual(
          composed({ ...at, z: 3 }, turn, size).map((element) =>
            expect.closeTo(element, 5)
          )
        );
      })
  );

  it.effect(
    "places an object at every bit of its transform's place, and draws a flat one in the plane",
    () =>
      Effect.gen(function* () {
        const at = { x: 0.1 + 0.2, y: 1000.00001, z: -0.7 };
        const turn = Transform3d.axisAngle(0, 0, 1, 0.5);
        const made: Object3D[] = [];
        const renderer = makeRenderer();
        const { app } = yield* start(
          App.make(
            App.define({
              plugins: [
                Three.plugin,
                spawning(
                  [
                    Enemy,
                    Place.Position.of(at),
                    Place.Rotation.of(turn),
                    Place.Scale.of({ x: 1.1, y: 1.3, z: 0.7 }),
                  ],
                  [
                    Piece,
                    FlatPlace.Position.of({ x: 0.1, y: 0.7 }),
                    FlatPlace.Rotation.of({ angle: 0.5 }),
                  ]
                ),
              ],
              systems: [
                Three.objects(
                  Three.pool("th/EnemyObjects", {
                    make: () => {
                      const object = new Object3D();
                      made.push(object);
                      return object;
                    },
                  }),
                  { of: Enemy, transform: Place }
                ),
                Three.instances(
                  Three.batch("th/Pieces", { geometry, material }),
                  { of: Piece, transform: FlatPlace }
                ),
              ],
            })
          ),
          renderer
        );
        yield* app.frame();
        // Three.js keeps an object's place in 64-bit floats: every bit of it.
        expect(made).toHaveLength(1);
        const [enemy] = made;
        expect(enemy!.position.toArray()).toEqual([at.x, at.y, at.z]);
        expect(enemy!.scale.toArray()).toEqual([1.1, 1.3, 0.7]);
        expectTurned(enemy!, turn);
        // A flat transform's piece is drawn in the x-y plane, turned about z.
        expect(rowsOf(meshOf(renderer.scene, "th/Pieces"))).toEqual([
          composed(
            { x: 0.1, y: 0.7, z: 0 },
            Transform3d.axisAngle(0, 0, 1, 0.5),
            { x: 1, y: 1, z: 1 }
          ).map((element) => expect.closeTo(element, 6)),
        ]);
      })
  );

  it.effect(
    "draws it between two ticks from its transform's smooth, where a camera of the game's own sees it, and where it landed when it teleports",
    () =>
      Effect.gen(function* () {
        // Each tick, every enemy runs on, but one at 20, which teleports to
        // 500.
        const Run = System.tick("th/Run", function* () {
          (yield* Query.View(
            Query.all(Place.Position, Place.Teleports).pipe(
              Query.with(Enemy),
              Query.writes(Place.Position, Place.Teleports)
            )
          )).each((position, teleports) => {
            if (position.x === 20) {
              position.x = 500;
              teleports.count += 1;
            } else {
              position.x += 10;
            }
          });
        });
        const camera: number[] = [];
        const Camera = System.frame("th/Camera", function* () {
          const smooth = yield* Place.smooth;
          (yield* Query.View(Enemies)).each((position, entity) => {
            camera.push(smooth.position(entity, position).x);
          });
        });
        const renderer = makeRenderer();
        const { app } = yield* start(
          App.make(
            App.define({
              plugins: [
                Three.plugin,
                spawning([
                  Enemy,
                  Place.Position.of({ x: 0, y: 1, z: 0 }),
                  Place.Teleports,
                ]),
              ],
              systems: [
                Run,
                Three.instances(
                  Three.batch("th/Enemies", { geometry, material }),
                  { of: Enemy, transform: Place, smooth: true }
                ),
                Camera,
              ],
            })
          ),
          renderer
        );
        const drawn: number[] = [];
        for (let i = 0; i < 4; i++) {
          yield* app.tick(1);
          yield* app.frame(0.5);
          drawn.push(rowsOf(meshOf(renderer.scene, "th/Enemies"))[0]![12]!);
        }
        // Where it is the first frame it is seen, then halfway from where it
        // was a tick ago, but where it landed after the teleport.
        expect(drawn).toEqual([10, 15, 500, 505]);
        expect(camera).toEqual(drawn);
      })
  );
});
