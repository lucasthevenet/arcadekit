// @vitest-environment happy-dom
// THROWAWAY PROTOTYPE: see README.md.
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Action,
  App,
  Driver,
  Field,
  Plugin,
  Seed,
  Singleton,
  System,
  View,
} from "arcadekit";
import {
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Schema,
  Scope,
  Stream,
} from "effect";

import * as Protocol from "./protocol.ts";
import * as Scene from "./scene.ts";
import * as SceneCanvas from "./sceneCanvas.ts";

// --- the games ----------------------------------------------------------------------

/** What happened, in order, and who drew each frame. */
const log: string[] = [];
const drew: string[] = [];

/** What the canvas gives every scene on it, as a renderer would. */
class Paint extends Context.Service<Paint, { readonly made: number }>()(
  "stage/Paint"
) {
  static made = 0;
  static readonly layer = () =>
    Layer.effect(
      Paint,
      Effect.sync(() => ({ made: ++Paint.made }))
    );
}

const Counter = Singleton.define(
  "stage/Counter",
  { ticks: Field.i32, ready: Field.i32 },
  { ticks: 0, ready: 0 }
);
class Over extends Data.TaggedError("Over")<{}> {}

const Hud = View.define("stage/Hud", { ticks: 0 });
const Boost = Action.define("stage/Boost");
const Room = View.define("stage/Room", { ready: false, ticks: 0 });
const Ready = Action.define("stage/Ready");

/** What a UI reads of a game a player plays, and what it asks of it. */
const Play = Protocol.make("stage/Play", { Hud, Boost });
/** What a UI reads of the page's own game, where its player waits. */
const Lobby = Protocol.make("stage/Lobby", { Room, Ready });

const opened = (label: string) =>
  Plugin.make(`stage/Open/${label}`, {
    layer: Layer.effectDiscard(
      Effect.acquireRelease(
        Effect.sync(() => log.push(`${label} made`)),
        () => Effect.sync(() => log.push(`${label} closed`))
      )
    ),
  });
const draws = (label: string) =>
  System.frame(`stage/Draw/${label}`, function* () {
    yield* Paint;
    drew.push(label);
  });
const counts = (label: string, overAt = Infinity) =>
  System.tick(`stage/Count/${label}`, function* () {
    const counter = yield* Singleton.Write(Counter);
    if (counter.ticks >= overAt) {
      return yield* new Over();
    }
    counter.ticks++;
  });

/** A game a player plays, over at tick `overAt`. */
const played = (label: string, overAt: number) =>
  App.define({
    plugins: [View.plugin, opened(label)],
    handlers: [
      Action.handler(Boost, function* () {
        (yield* Singleton.Write(Counter)).ticks += 100;
      }),
    ],
    systems: [
      counts(label, overAt),
      draws(label),
      View.publish(Hud, function* () {
        return { ticks: (yield* Singleton.Read(Counter)).ticks };
      }),
    ],
  });

const Sky = App.define({ plugins: [opened("sky")], systems: [draws("sky")] });

const Waiting = App.define({
  plugins: [View.plugin, opened("own")],
  handlers: [
    Action.handler(Ready, function* () {
      (yield* Singleton.Write(Counter)).ready = 1;
    }),
  ],
  systems: [
    counts("own"),
    draws("own"),
    View.publish(Room, function* () {
      const { ready, ticks } = yield* Singleton.Read(Counter);
      return { ready: ready === 1, ticks };
    }),
  ],
});

// --- the scenes ---------------------------------------------------------------------

/** How long a game was when it was over. */
const lasted = (run: {
  readonly app: { readonly read: App.App["read"] };
}): Effect.Effect<{ readonly ticks: number }> =>
  Effect.map(run.app.read(Singleton.Read(Counter)), ({ ticks }) => ({ ticks }));

const Title = Scene.make("Title", {
  start: () => Driver.start(Sky, { hz: 60 }),
});

const Solo = Scene.make("Solo", {
  args: { hero: Schema.String },
  protocols: [Play],
  start: ({ hero }) =>
    Driver.start(played(`solo ${hero}`, 500), { hz: 60 }).pipe(
      Seed.withSeed(1)
    ),
  ended: (run, error) =>
    error._tag === "Over" ? lasted(run) : Effect.fail(error),
});

const Match = Scene.make("Match", {
  args: { room: Schema.String },
  protocols: [Play],
  start: ({ room }) =>
    Driver.start(played(`match ${room}`, 5), { hz: 60 }).pipe(Seed.withSeed(1)),
  ended: (run, error) =>
    error._tag === "Over" ? lasted(run) : Effect.fail(error),
});

/** The page's own game. Once its player is ready, a match covers it. */
const Own = Scene.make("Own", {
  args: { room: Schema.String },
  protocols: [Lobby],
  start: () => Driver.start(Waiting, { hz: 60 }).pipe(Seed.withSeed(1)),
  during: (run, { room }) =>
    Effect.gen(function* () {
      yield* run.ui.changes(Room).pipe(
        Stream.filter(({ ready }) => ready),
        Stream.runHead
      );
      const { ticks } = yield* Scene.run(Match, { room });
      log.push(`match of ${room} lasted ${ticks}`);
      return yield* Effect.never;
    }),
});

const Stage = SceneCanvas.make("stage/Stage", {
  scenes: [Title, Solo, Own],
  layer: Paint.layer,
  devices: (canvas) => ({
    target: canvas,
    window: new EventTarget(),
    gamepads: () => [],
  }),
});

const Play$ = Protocol.bridge(Play);
const Lobby$ = Protocol.bridge(Lobby);

/** A Command of the page's own, which reaches a scene by its name. */
class Peek extends Command.Service<Peek>()("stage/Peek") {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const stage = yield* Effect.context<SceneCanvas.Stage<"stage/Stage">>();
      return () =>
        Effect.gen(function* () {
          for (const scene of [Solo, Own] as const) {
            const seen = yield* Stage.within(scene, (run, args) =>
              Effect.map(
                lasted(run),
                ({ ticks }) => `${JSON.stringify(args)} at ${ticks}`
              )
            ).pipe(
              Effect.catchTag("NotPlaying", (error) =>
                Effect.succeed(`${error.scene} does not play`)
              )
            );
            log.push(`peek: ${seen}`);
          }
        }).pipe(Effect.provide(stage));
    })
  );
}

// --- the page -----------------------------------------------------------------------

const Message = UiSchema.TaggedEnum({
  ChangedScene: { scene: Schema.NullOr(Stage.Scene) },
  ClickedAgain: {},
  ChangedPaused: { paused: Schema.Boolean },
  ChangedHud: { ticks: Schema.Number },
  ChangedRoom: { ready: Schema.Boolean, ticks: Schema.Number },
  ClickedBoost: {},
  ClickedReady: {},
  ClickedPeek: {},
  Followed: { room: Schema.String },
  Told: { text: Schema.String },
});

const Model = Schema.Struct({
  scene: Schema.NullOr(Stage.Scene),
  runs: Schema.Number,
  paused: Schema.Boolean,
  hud: Schema.Number,
  room: Schema.Struct({ ready: Schema.Boolean, ticks: Schema.Number }),
  followed: Schema.Array(Schema.String),
  told: Schema.Array(Schema.String),
});

const PageView = Html.component({
  name: "Page",
  model: Model,
  message: Message,
}).make({
  init: () => ({
    scene: null,
    runs: 0,
    paused: false,
    hud: -1,
    room: { ready: false, ticks: -1 },
    followed: [],
    told: [],
  }),
  update: {
    ChangedScene: ($, { scene }) => $.evolve({ scene }),
    ClickedAgain: ($) => $.evolve({ runs: (n) => n + 1 }),
    ChangedPaused: ($, { paused }) => $.evolve({ paused }),
    ChangedHud: ($, { ticks }) => $.evolve({ hud: ticks }),
    ChangedRoom: ($, room) => $.evolve({ room }),
    ClickedBoost: ($) => $.run(Play$.Boost.make()),
    ClickedReady: ($) => $.run(Lobby$.Ready.make()),
    ClickedPeek: ($) => $.run(Peek.make()),
    Followed: ($, { room }) => $.evolve({ followed: (all) => [...all, room] }),
    Told: ($, { text }) => $.evolve({ told: (all) => [...all, text] }),
  },
  subscriptions: () => [
    Play$.Hud.watch((hud) => Message.ChangedHud(hud)),
    Lobby$.Room.watch((room) => Message.ChangedRoom(room)),
    Stage.follow(
      Own,
      (_run, { room }) => Stream.make(room),
      (room) => Message.Followed({ room })
    ),
  ],
  view: (h, model) =>
    h.canvas.onMount(
      Stage.mount({
        scene: model.scene,
        key: model.runs,
        paused: model.paused,
      }).pipe(
        Mount.map((told) => {
          if (told._tag === "Started") {
            expectTypeOf(told.scene).toEqualTypeOf<"Title" | "Solo" | "Own">();
            return Message.Told({ text: `${told.scene} started` });
          }
          if (told.scene === "Solo") {
            // The scene's own result and failure, by its name.
            expectTypeOf(told.exit).toEqualTypeOf<
              Exit.Exit<{ readonly ticks: number }, Over>
            >();
            return Message.Told({
              text: Exit.isSuccess(told.exit)
                ? `Solo ended at ${told.exit.value.ticks}`
                : "Solo failed",
            });
          }
          return Message.Told({ text: `${told.scene} ended` });
        })
      )
    ),
});

const Page = Component.provide(
  PageView,
  Peek.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(Play$.layer, Lobby$.layer, Stage.layer))
  ),
  { local: true }
);

// --- the test -----------------------------------------------------------------------

let state: () => unknown = () => undefined;
const until = (holds: () => boolean, what: string) =>
  Effect.gen(function* () {
    for (let waited = 0; !holds(); waited += 5) {
      if (waited > 1000) {
        return yield* Effect.die(
          new Error(`Waited a second for ${what}. ${JSON.stringify(state())}`)
        );
      }
      yield* Effect.sleep("5 millis");
    }
  });

describe("SceneCanvas (prototype)", () => {
  it.live(
    "plays the scene its page names, stops it before the next, plays it again on another key, and has each bridge read the scene on top that speaks its protocol while a match covers the page's own game",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        let now = 0;
        const turn = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            yield* until(() => display.pending > 0, "a frame asked for");
            display.frame(now);
            now += 1000 / 60;
            yield* Effect.sleep("2 millis");
          }
        });
        const scope = yield* Scope.make();
        const container = document.createElement("div");
        document.body.append(container);
        const root = yield* BrowserHost.mountEffect(Page, {}, container).pipe(
          Effect.provide(Driver.layer(display)),
          Scope.provide(scope)
        );
        const model = () => root.model()!;
        state = () => ({ model: model(), log, drew, pending: display.pending });

        // No scene: nothing plays.
        yield* Effect.sleep("30 millis");
        expect(display.pending).toBe(0);
        expect(log).toEqual([]);

        // The title: a scene with no protocol, which no bridge reads.
        root.send(Message.ChangedScene({ scene: Title.of() }));
        yield* until(() => model().told.length === 1, "the title started");
        yield* turn(2);
        expect(drew).toEqual(["sky", "sky"]);
        expect(model().hud).toBe(-1);

        // A solo run: the title is closed before the run is made.
        root.send(Message.ChangedScene({ scene: Solo.of({ hero: "ada" }) }));
        yield* until(() => model().told.length === 2, "the solo run started");
        expect(log).toEqual(["sky made", "sky closed", "solo ada made"]);
        // A scene the page replaced did not end: the page hears of no end.
        expect(model().told).toEqual(["Title started", "Solo started"]);
        yield* turn(4);
        yield* until(() => model().hud === 3, "the HUD of the solo run");
        expect(Paint.made).toBe(1);

        // The same scene on another key: stopped, then started again.
        log.length = 0;
        root.send(Message.ClickedAgain());
        yield* until(() => log.length === 2, "the solo run again");
        expect(log).toEqual(["solo ada closed", "solo ada made"]);
        yield* turn(2);
        yield* until(() => model().hud === 1, "the HUD of the second run");

        // A Command of the protocol, and one of the page's own.
        root.send(Message.ClickedBoost());
        yield* Effect.sleep("30 millis");
        yield* turn(1);
        yield* until(() => model().hud === 102, "the boost");
        root.send(Message.ClickedPeek());
        yield* until(() => log.length === 4, "the peek");
        expect(log.slice(2)).toEqual([
          'peek: {"hero":"ada"} at 102',
          "peek: Own does not play",
        ]);

        // Its end is its result: over at tick 500, which the boosts reach.
        for (let i = 0; i < 4; i++) {
          root.send(Message.ClickedBoost());
        }
        yield* Effect.sleep("30 millis");
        yield* turn(1);
        yield* until(
          () => model().told.at(-1) === "Solo ended at 502",
          "the solo run's end"
        );

        // The page's own game. The lobby's bridge reads it, and the
        // subscription that follows it is handed its args.
        log.length = 0;
        drew.length = 0;
        root.send(Message.ChangedScene({ scene: Own.of({ room: "r1" }) }));
        yield* until(() => model().told.at(-1) === "Own started", "its start");
        yield* turn(3);
        yield* until(() => model().room.ticks === 2, "the room of two ticks");
        expect(model().followed).toEqual(["r1"]);
        expect(drew).toEqual(["own", "own", "own"]);

        // Its player is ready, and a match covers it: only the match draws,
        // and the bridge of play reads the match.
        root.send(Message.ClickedReady());
        yield* Effect.sleep("30 millis");
        yield* turn(1);
        yield* until(() => log.includes("match r1 made"), "the match");
        drew.length = 0;
        yield* turn(3);
        yield* until(() => model().hud === 2, "the HUD of the match");
        expect(drew).toEqual(["match r1", "match r1", "match r1"]);
        // The lobby's bridge still reads the page's own game, covered.
        expect(model().room).toMatchObject({ ready: true, ticks: 3 });
        root.send(Message.ClickedPeek());
        yield* until(() => log.some((line) => line.includes("peek: {")), "it");
        expect(log.filter((line) => line.startsWith("peek"))).toEqual([
          "peek: Solo does not play",
          'peek: {"room":"r1"} at 3',
        ]);

        // The view pauses the scene on top: the match.
        root.send(Message.ChangedPaused({ paused: true }));
        yield* Effect.sleep("30 millis");
        yield* turn(3);
        expect(model().hud).toBe(2);
        root.send(Message.ChangedPaused({ paused: false }));
        yield* Effect.sleep("30 millis");

        // The match ends, and the page's own game draws again where it stood.
        drew.length = 0;
        yield* turn(4);
        yield* until(
          () => log.includes("match of r1 lasted 5"),
          "the match's result"
        );
        expect(log).toContain("match r1 closed");
        drew.length = 0;
        yield* turn(2);
        yield* until(() => model().room.ticks === 4, "its room again");
        expect(drew).toEqual(["own", "own"]);
        expect(model().told.at(-1)).toBe("Own started");

        // The canvas goes: what it held is closed.
        yield* Scope.close(scope, Exit.void);
        expect(log).toContain("own closed");
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
      })
  );
});
