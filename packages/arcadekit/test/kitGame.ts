/**
 * The kit's game of the corpus of saves, for `Corpus.test.ts`: a game whose
 * save holds each component, singleton, state and event of the kit that a
 * save can hold, in fields of every kind, so that a change to the kit that
 * stops a save of an earlier build from loading fails its test.
 */
import { Effect, Schema } from "effect";

import {
  Action,
  App,
  Assets,
  Color,
  Commands,
  Component,
  Event,
  Field,
  Grid,
  Input,
  Overlap,
  Plugin,
  Query,
  Random,
  Save,
  Seed,
  Singleton,
  State,
  System,
  Time,
  Timeline,
  Timer,
  Transform2d,
  Transform3d,
} from "../src/index.ts";
import { withRepeatingRandom } from "./checks.ts";

const Phase = State.define("kit/Phase", ["title", "playing"]);

const Kinds = Component.define("kit/Kinds", {
  small: Field.u8,
  mid: Field.u16,
  count: Field.u32,
  signed: Field.i32,
  single: Field.f32,
  double: Field.f64,
  flag: Field.bool,
  triple: Field.array(Field.f32, 3),
  target: Field.entity,
  names: Field.json<readonly string[]>([]),
  big: Field.schema(Schema.BigInt, 0n),
  floor: Grid.tiles(2, 2),
  wait: Timer.field,
  handle: Field.transient<string>(),
});

const Spark = Component.tag("kit/Spark");

const Score = Singleton.define(
  "kit/Score",
  {
    tally: Field.u32,
    seen: Field.u32,
    sky: Field.u32,
    bonus: Field.u32,
  },
  { tally: 0, seen: 0, sky: 0, bonus: 0 }
);

const Ping = Event.define("kit/Ping", Schema.Struct({ tick: Schema.Int }));

const Begin = Action.define("kit/Begin");
const begin = Action.handler(Begin, function* () {
  (yield* State.Setter(Phase)).set("playing");
});

const Ship = Query.all(Transform2d.Position, Transform2d.Teleports).pipe(
  Query.writes(Transform2d.Position, Transform2d.Teleports)
);
const Sparks = Query.all().pipe(Query.with(Spark));

const Nudge = Action.define("kit/Nudge");
const nudge = Action.handler(Nudge, function* () {
  (yield* Query.View(Ship)).each((position, teleports) => {
    position.x += 1;
    teleports.count += 1;
  });
  const [spark] = (yield* Query.View(Sparks)).entities();
  if (spark !== undefined) {
    (yield* Commands).despawn(spark);
  }
  (yield* Event.Emitter(Ping)).emit({ tick: -1 });
});

const Paint = Action.define("kit/Paint", {
  payload: Schema.Struct({ hex: Schema.Int }),
});
const paint = Action.handler(Paint, function* ({ hex }) {
  (yield* Singleton.Write(Score)).sky = hex;
});
const Sky = Assets.bundle("kit/Sky", {
  colour: Assets.json("/sky.json", Schema.Struct({ hex: Schema.Int })),
});
const SkyReady = Assets.onReady(Sky, paint, ({ colour }) => colour);

const Enter = State.onEnter(Phase, "playing", "kit/Enter", function* () {
  (yield* Commands.spawns(Transform2d.Position).pipe(
    State.scoping(Phase, "playing")
  )).spawn(Transform2d.Position.of({ x: 4, y: 4 }));
});

const Beat = System.tick("kit/Beat", function* () {
  const { tick } = yield* Time;
  (yield* Event.Emitter(Ping)).emit({ tick });
  (yield* Event.Emitter(Save.Asked)).emit({ slot: "kit" });
});

const Hear = System.tick("kit/Hear", function* () {
  const heard = (yield* Event.Reader(Ping)).read().length;
  (yield* Singleton.Write(Score)).seen += heard;
});

const Tally = System.tick("kit/Tally", function* () {
  const random = yield* Random;
  (yield* Singleton.Write(Score)).tally += 1 + Math.floor(random.next() * 3);
}).pipe(Timer.every(0.1));

const Moved = Query.all(Transform2d.Position).pipe(
  Query.changed(Transform2d.Position)
);
const Watch = System.tick("kit/Watch", function* () {
  let seen = (yield* Query.View(Moved)).entities().length;
  seen += (yield* Query.Removed(Spark)).read().length;
  (yield* Singleton.Write(Score)).seen += seen;
});

const Rules = Plugin.make("kit/Rules", {
  plugins: [Input.plugin, Timeline.plugin, SkyReady],
  systems: [Enter, Beat, Hear, Tally, Watch],
  handlers: [begin, nudge],
  setup: Effect.gen(function* () {
    const commands = yield* Commands.spawns(
      Transform2d.Position,
      Transform2d.Rotation,
      Transform2d.Scale,
      Transform2d.Teleports,
      Overlap.Circle,
      Color.Rgb,
      Transform3d.Position,
      Transform3d.Rotation,
      Transform3d.Scale,
      Transform3d.Teleports,
      Overlap.Box,
      Timer.Lifetime,
      Kinds,
      Spark
    );
    const ship = commands.spawn(
      Transform2d.Position.of({ x: 1.5, y: -2.25 }),
      Transform2d.Rotation.of({ angle: 0.5 }),
      Transform2d.Scale.of({ x: 2, y: 2 }),
      Transform2d.Teleports,
      Overlap.Circle.of({ radius: 1 }),
      Color.Rgb.of(Color.hex(0xff6188))
    );
    commands.spawn(
      Transform3d.Position.of({ x: 1, y: 2, z: 3 }),
      Transform3d.Rotation.of(Transform3d.axisAngle(0, 1, 0, 0.25)),
      Transform3d.Scale.of({ x: 1, y: 2, z: 1 }),
      Transform3d.Teleports.of({ count: 1 }),
      Overlap.Box.of({ halfWidth: 1, halfHeight: 2 }),
      Timer.lifetime(60)
    );
    commands.spawn(
      Kinds.of({
        small: 200,
        mid: 60_000,
        count: 4_000_000_000,
        signed: -7,
        single: 0.5,
        double: 0.1,
        flag: true,
        triple: new Float32Array([1, 2, 3]),
        target: ship,
        names: ["a", "b"],
        big: 12_345_678_901_234_567_890n,
        floor: Grid.fill(2, 2, 3),
        wait: 0.75,
        handle: "not saved",
      })
    );
    commands.spawn(Spark);
    commands.spawn(Spark);
  }),
});

export const Kit = App.define({ plugins: [Rules] });

/**
 * A save of the kit's game taken with actions queued and events waiting to be
 * read. Its app is made under `Seed.withSeed`, and a `SecureRandom` that
 * repeats its bytes, which the app draws the token of its saves' ids from,
 * so that every run takes the same bytes.
 */
export const played = Effect.gen(function* () {
  const app = yield* withRepeatingRandom(
    App.make(Kit).pipe(Seed.withSeed(1)),
    "kit"
  );
  yield* app.enqueue(Input.Report, {
    down: ["Space"],
    axes: { PointerX: 0.25 },
  });
  yield* app.enqueueByName(Input.Report.name, { down: ["KeyA"] }, "guest");
  yield* app.enqueueByName(`arcadekit/Assets.onReady(${Sky.name})`, {
    key: null,
    payload: { hex: 0x33_66_99 },
  });
  yield* app.enqueue(Begin);
  for (let tick = 0; tick < 12; tick++) {
    yield* app.tick(1 / 60);
  }
  yield* app.dispatch(Nudge);
  yield* app.dispatch(Timeline.Undo);
  yield* app.enqueue(Input.Report, { up: ["Space"] });
  return yield* Save.make(app);
});
