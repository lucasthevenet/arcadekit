// @vitest-environment happy-dom
import { Command, Component, Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { describe, expect, it } from "@effect/vitest";
import {
  Action,
  App,
  Driver,
  Event,
  Field,
  Plugin,
  Seed,
  Singleton,
  System,
  Test,
  View,
} from "arcadekit";
import {
  Cause,
  Context,
  Data,
  Effect,
  Exit,
  Layer,
  Schema,
  Scope,
} from "effect";

import { Bridge, Canvas } from "../src/index.ts";

// --- a game, and what it tells the test -------------------------------------------

const Hud = View.define("ui/Hud", { ticks: 0, score: 0 });
const Scored = Event.define("ui/Scored", Schema.Struct({ score: Schema.Int }));
const Bonus = Action.define("ui/Bonus");
const Jam = Action.define("ui/Jam");
class Jammed extends Data.TaggedError("Jammed")<{}> {}

/**
 * What the canvas's layer and the games opened, what is open now, and the
 * frames drawn, from the start of a test.
 */
const open = {
  layers: 0,
  layersMade: 0,
  apps: 0,
  appsMade: 0,
  skies: 0,
  frames: 0,
};
const counted0 = { ...open };

/** What a canvas gives every run on it, as a renderer would. */
class Paint extends Context.Service<
  Paint,
  { readonly canvas: HTMLCanvasElement }
>()("ui/Paint") {
  static readonly layer = (canvas: HTMLCanvasElement) =>
    Layer.effect(
      Paint,
      Effect.acquireRelease(
        Effect.sync(() => {
          open.layers++;
          open.layersMade++;
          return { canvas };
        }),
        () =>
          Effect.sync(() => {
            open.layers--;
          })
      )
    );
}

const Counter = Singleton.define(
  "ui/Counter",
  { ticks: Field.i32, score: Field.i32, jammed: Field.i32 },
  { ticks: 0, score: 0, jammed: 0 }
);

const Count = System.tick("ui/Count", function* () {
  const counter = yield* Singleton.Write(Counter);
  if (counter.jammed === 1) {
    return yield* new Jammed();
  }
  counter.ticks++;
  if (counter.ticks % 3 === 0) {
    counter.score++;
    (yield* Event.Emitter(Scored)).emit({ score: counter.score });
  }
});

const Draw = System.frame("ui/Draw", function* () {
  yield* Paint;
  open.frames++;
});

const counted = (name: string, each: () => void, after: () => void) =>
  Plugin.make(name, {
    layer: Layer.effectDiscard(
      Effect.acquireRelease(Effect.sync(each), () => Effect.sync(after))
    ),
  });

const Catch = App.define({
  plugins: [
    View.plugin,
    counted(
      "ui/Open",
      () => {
        open.apps++;
        open.appsMade++;
      },
      () => {
        open.apps--;
      }
    ),
  ],
  handlers: [
    Action.handler(Bonus, function* () {
      const counter = yield* Singleton.Write(Counter);
      counter.score += 10;
      (yield* Event.Emitter(Scored)).emit({ score: counter.score });
    }),
    Action.handler(Jam, function* () {
      (yield* Singleton.Write(Counter)).jammed = 1;
    }),
  ],
  systems: [
    Count,
    Draw,
    View.publish(Hud, function* () {
      const { ticks, score } = yield* Singleton.Read(Counter);
      return { ticks, score };
    }),
  ],
});

const Sky = App.define({
  plugins: [
    counted(
      "ui/Sky",
      () => {
        open.skies++;
      },
      () => {
        open.skies--;
      }
    ),
  ],
  systems: [Draw],
});

/** What a run is started with: its seed, and whether it begins with a bonus. */
const Run = Schema.Struct({
  seed: Schema.Number,
  bonus: Schema.Boolean,
});

const Play = Bridge.make("ui/Play", { Hud, Scored, Bonus, Jam });

const Screen = Canvas.make("ui/Screen", {
  bridge: Play,
  args: Run,
  start: ({ seed, bonus }) =>
    Driver.start(Catch, { hz: 60 }).pipe(
      Seed.withSeed(seed),
      // A run's first action is its start's to send, before any tick.
      Effect.tap((run) => (bonus ? run.ui.send(Bonus) : Effect.void))
    ),
  layer: Paint.layer,
  // Devices of its own, which the test leaves alone.
  devices: (canvas) => ({
    target: canvas,
    window: new EventTarget(),
    gamepads: () => [],
  }),
  backdrop: Driver.start(Sky, { hz: 60 }),
});

/** A Command of the page's own, which reaches the run on the canvas. */
class Gift extends Command.Service<Gift>()("ui/Gift") {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const stage = yield* Effect.context<Bridge.Stage<"ui/Play">>();
      return () =>
        Screen.run.pipe(
          Effect.flatMap((run) => run.ui.send(Bonus)),
          Effect.provide(stage),
          Effect.orDie
        );
    })
  );
}

// --- the component that owns the canvas -------------------------------------------

const Message = UiSchema.TaggedEnum({
  ChangedRun: { run: Schema.NullOr(Run) },
  ChangedPaused: { paused: Schema.Boolean },
  ChangedHud: { ticks: Schema.Number, score: Schema.Number },
  Scored: { score: Schema.Number },
  ClickedBonus: {},
  ClickedGift: {},
  ClickedJam: {},
  FailedRun: { reason: Schema.String },
});

const Model = Schema.Struct({
  run: Schema.NullOr(Run),
  paused: Schema.Boolean,
  ticks: Schema.Number,
  score: Schema.Number,
  // Every HUD the view was handed, and every Scored event.
  huds: Schema.Number,
  heard: Schema.Array(Schema.Number),
  failures: Schema.Array(Schema.String),
});

const MatchView = Html.component({
  name: "Match",
  model: Model,
  message: Message,
}).make({
  init: () => ({
    run: null,
    paused: false,
    ticks: 0,
    score: 0,
    huds: 0,
    heard: [],
    failures: [],
  }),
  update: {
    ChangedRun: ($, { run }) => $.evolve({ run, heard: [] }),
    ChangedPaused: ($, { paused }) => $.evolve({ paused }),
    ChangedHud: ($, { ticks, score }) =>
      $.evolve({ ticks, score, huds: (n) => n + 1 }),
    Scored: ($, { score }) => $.evolve({ heard: (all) => [...all, score] }),
    ClickedBonus: ($) => $.run(Play.Bonus.make()),
    ClickedGift: ($) => $.run(Gift.make()),
    ClickedJam: ($) => $.run(Play.Jam.make()),
    FailedRun: ($, { reason }) =>
      $.evolve({ failures: (all) => [...all, reason] }),
  },
  subscriptions: () => [
    Play.Hud.watch((hud) => Message.ChangedHud(hud), { every: "40 millis" }),
    Play.Scored.on(({ score }) => Message.Scored({ score })),
  ],
  view: (h, model) =>
    h.canvas.onMount(
      Screen.mount({ run: model.run, paused: model.paused }).pipe(
        Mount.map((cause) => Message.FailedRun({ reason: Cause.pretty(cause) }))
      )
    ),
});

const Match = Component.provide(
  MatchView,
  Gift.layer.pipe(Layer.provideMerge(Play.layer)),
  { local: true }
);

// --- the test ---------------------------------------------------------------------

/** Waits, in real time, until `holds` does, or fails after a second. */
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

/** A page whose display the test advances, and a way to turn its frames. */
const makeFrames = () => {
  const display = Driver.makeManualDisplay();
  let now = 0;
  // Frames one at a time, as a page has them: the runs' loops ask for the
  // next on the UI's scheduler, after the frame before.
  const turn = Effect.fnUntraced(function* (count: number) {
    for (let i = 0; i < count; i++) {
      yield* until(() => display.pending > 0, "a frame asked for");
      display.frame(now);
      now += 1000 / 60;
    }
  });
  return { display, turn };
};

describe("Canvas.make", () => {
  it.live(
    "hosts runs on one canvas with one layer: a backdrop with no run, a run whose views, events and sends reach the UI, paused while the view says, replaced by the next, and all closed with the canvas",
    () =>
      Effect.gen(function* () {
        Object.assign(open, counted0);
        const { display, turn } = makeFrames();
        const scope = yield* Scope.make();
        const container = document.createElement("div");
        document.body.append(container);
        const root = yield* BrowserHost.mountEffect(Match, {}, container).pipe(
          Effect.provide(Driver.layer(display)),
          Scope.provide(scope)
        );
        const model = () => root.model()!;
        state = () => ({
          model: model(),
          open,
          frames: open.frames,
          pending: display.pending,
        });

        // No run: the canvas made its layer and plays the backdrop.
        yield* until(
          () => open.skies === 1 && display.pending === 1,
          "the backdrop"
        );
        expect(open).toMatchObject({ layers: 1, layersMade: 1, apps: 0 });
        yield* turn(3);
        // A frame's loop goes on after the display hands it the frame, and
        // may finish it on a later task: wait for its drawing, not assume it.
        yield* until(() => open.frames === 3, "three frames drawn");

        // A run replaces the backdrop on the same canvas and layer.
        root.send(Message.ChangedRun({ run: { seed: 1, bonus: false } }));
        yield* until(
          () => open.apps === 1 && display.pending === 1,
          "the first run"
        );
        expect(open).toMatchObject({ layers: 1, layersMade: 1, skies: 0 });
        // A frame every 10 ms: the HUD changes on each.
        for (let i = 0; i < 13; i++) {
          yield* turn(1);
          yield* Effect.sleep("10 millis");
        }
        yield* until(() => model().ticks === 12, "the HUD of 12 ticks");
        expect(model().score).toBe(4);
        // Each event once, as a message.
        expect(model().heard).toEqual([1, 2, 3, 4]);
        // Read at most once each 40 ms, the HUD was handed a few times.
        expect(model().huds).toBeLessThanOrEqual(6);

        // A send through a Command; its event comes back.
        root.send(Message.ClickedBonus());
        yield* Effect.sleep("50 millis");
        yield* turn(1);
        yield* until(() => model().heard.length === 5, "the bonus");
        expect(model().heard.at(-1)).toBe(14);

        // Paused, no tick runs, and the frame stage still draws.
        root.send(Message.ChangedPaused({ paused: true }));
        yield* Effect.sleep("50 millis");
        const drawn = open.frames;
        yield* turn(30);
        yield* until(
          () => open.frames === drawn + 30,
          "30 frames drawn while paused"
        );
        expect(model().ticks).toBe(13);
        root.send(Message.ChangedPaused({ paused: false }));
        yield* Effect.sleep("50 millis");
        yield* turn(3);
        yield* until(() => model().ticks === 16, "ticks after the pause");

        // A new run: the old app is closed, the new one starts at 0, on the
        // same layer.
        root.send(Message.ChangedRun({ run: { seed: 2, bonus: false } }));
        yield* until(
          () => open.appsMade === 2 && display.pending === 1,
          "the second run"
        );
        expect(open).toMatchObject({ apps: 1, layers: 1, layersMade: 1 });
        yield* turn(4);
        yield* until(() => model().ticks === 3, "the second run's HUD");
        expect(model().heard).toEqual([1]);

        // A Command of the page's own reaches the run that plays now.
        root.send(Message.ClickedGift());
        yield* Effect.sleep("50 millis");
        yield* turn(1);
        yield* until(() => model().heard.length === 2, "the gift");
        expect(model().heard).toEqual([1, 11]);

        // A run that fails is reported, and the canvas hosts the next.
        root.send(Message.ClickedJam());
        yield* Effect.sleep("50 millis");
        yield* turn(1);
        yield* until(() => model().failures.length === 1, "the failure");
        expect(model().failures[0]).toContain("Jammed");
        expect(open.apps).toBe(0);

        // The update that names a run can't send its first action, and the
        // run's start can: its bonus is applied on its first tick.
        root.send(Message.ChangedRun({ run: { seed: 3, bonus: true } }));
        yield* until(
          () => open.appsMade === 3 && display.pending === 1,
          "the third run"
        );
        expect(open.layersMade).toBe(1);
        // The first frame runs no tick, and the second runs the first.
        yield* turn(2);
        yield* until(() => model().ticks === 1, "the third run's first tick");
        expect(model().score).toBe(10);
        expect(model().heard).toEqual([10]);

        // Back to no run: the backdrop again.
        root.send(Message.ChangedRun({ run: null }));
        yield* until(() => open.skies === 1, "the backdrop again");
        expect(open.apps).toBe(0);

        // The canvas goes: everything it held is closed.
        yield* Scope.close(scope, Exit.void);
        expect(open).toMatchObject({ layers: 0, apps: 0, skies: 0 });
        expect(display.pending).toBe(0);
        expect(display.watching).toBe(0);
      })
  );
});

describe("Bridge.make's layerOf", () => {
  it.live(
    "runs a page's own component, its canvas's mount among it, over the game a test steps: a view a tick publishes reaches the model, and a Command reaches the game",
    () =>
      Effect.gen(function* () {
        Object.assign(open, counted0);
        // The page's game, stepped by the test, with a stand-in renderer.
        const game = yield* Test.make(Catch).pipe(
          Seed.withSeed(1),
          Effect.provideService(Paint, {
            canvas: document.createElement("canvas"),
          })
        );
        const Tested = Component.provide(
          MatchView,
          Gift.layer.pipe(Layer.provideMerge(Play.layerOf(game.ui))),
          { local: true }
        );
        const scope = yield* Scope.make();
        const container = document.createElement("div");
        document.body.append(container);
        const root = yield* BrowserHost.mountEffect(Tested, {}, container).pipe(
          Scope.provide(scope)
        );
        const model = () => root.model()!;
        state = () => ({ model: model(), open });

        // The view names a run, and the canvas plays nothing: no layer, no
        // app of its own, no backdrop.
        root.send(Message.ChangedRun({ run: { seed: 1, bonus: false } }));
        yield* Effect.sleep("60 millis");
        expect(open).toMatchObject({ layersMade: 0, appsMade: 1, skies: 0 });

        for (let i = 0; i < 3; i++) {
          yield* game.step();
        }
        yield* until(() => model().ticks === 3, "the HUD of three ticks");
        expect(model()).toMatchObject({ score: 1, heard: [1] });

        root.send(Message.ClickedBonus());
        yield* Effect.sleep("30 millis");
        yield* game.step();
        yield* until(() => model().heard.length === 2, "the bonus");
        expect(model().heard).toEqual([1, 11]);

        yield* Scope.close(scope, Exit.void);
        yield* game.app.close;
        expect(open.apps).toBe(0);
      })
  );
});

// --- a refusal, and a game with no bridge -------------------------------------------

class Taken extends Schema.TaggedError<Taken>()("Taken", {}) {}
const Seat = View.define("ui/Seat", { taken: false });
const Claim = Action.define("ui/Claim", {
  payload: Schema.Struct({ who: Schema.String }),
  error: Taken,
});
const Chair = Singleton.define("ui/Chair", { taken: Field.i32 }, { taken: 0 });
const Chairs = App.define({
  plugins: [View.plugin],
  handlers: [
    Action.handler(Claim, function* () {
      const chair = yield* Singleton.Write(Chair);
      if (chair.taken === 1) {
        return yield* Taken.make();
      }
      chair.taken = 1;
    }),
  ],
  systems: [
    View.publish(Seat, function* () {
      return { taken: (yield* Singleton.Read(Chair)).taken === 1 };
    }),
  ],
});
// The same rules, with nothing the UI can read.
const Blind = App.define({ handlers: Chairs.handlers });

const Seats = Bridge.make("ui/Seats", { Seat, Claim });
const Hall = Canvas.make("ui/Hall", {
  bridge: Seats,
  args: Schema.Struct({ blind: Schema.Boolean }),
  start: ({ blind }) =>
    blind
      ? Driver.start(Blind, { hz: 60 }).pipe(Seed.withSeed(1))
      : Driver.start(Chairs, { hz: 60 }).pipe(Seed.withSeed(1)),
  devices: (canvas) => ({
    target: canvas,
    window: new EventTarget(),
    gamepads: () => [],
  }),
});

const HallMessage = UiSchema.TaggedEnum({
  ChangedBlind: { blind: Schema.Boolean },
  ChangedSeat: { taken: Schema.Boolean },
  ClickedClaim: { who: Schema.String },
  Refused: { who: Schema.String, reason: Schema.String },
  Ended: { reason: Schema.String },
});
const HallView = Html.component({
  name: "Hall",
  model: Schema.Struct({
    blind: Schema.Boolean,
    taken: Schema.Boolean,
    refused: Schema.Array(Schema.String),
    ended: Schema.Array(Schema.String),
  }),
  message: HallMessage,
}).make({
  init: () => ({ blind: false, taken: false, refused: [], ended: [] }),
  update: {
    ChangedBlind: ($, { blind }) => $.evolve({ blind }),
    ChangedSeat: ($, { taken }) => $.evolve({ taken }),
    ClickedClaim: ($, { who }) => $.run(Seats.Claim.make({ who })),
    Refused: ($, { who, reason }) =>
      $.evolve({ refused: (all) => [...all, `${who}: ${reason}`] }),
    Ended: ($, { reason }) => $.evolve({ ended: (all) => [...all, reason] }),
  },
  subscriptions: () => [
    Seats.Seat.watch(({ taken }) => HallMessage.ChangedSeat({ taken })),
    Seats.Claim.rejected(({ payload, error }) =>
      HallMessage.Refused({ who: payload.who, reason: error._tag })
    ),
  ],
  view: (h, model) =>
    h.canvas.onMount(
      Hall.mount({ run: { blind: model.blind } }).pipe(
        Mount.map((cause) => HallMessage.Ended({ reason: Cause.pretty(cause) }))
      )
    ),
});
const HallPage = Component.provide(HallView, Seats.layer, { local: true });

describe("a bridge's action", () => {
  it.live(
    "hands the UI each refusal of an action by its handler as a message, with its payload and its error",
    () =>
      Effect.gen(function* () {
        const { display, turn } = makeFrames();
        const scope = yield* Scope.make();
        const container = document.createElement("div");
        document.body.append(container);
        const root = yield* BrowserHost.mountEffect(
          HallPage,
          {},
          container
        ).pipe(Effect.provide(Driver.layer(display)), Scope.provide(scope));
        const model = () => root.model()!;
        state = () => ({ model: model(), pending: display.pending });

        root.send(HallMessage.ClickedClaim({ who: "ada" }));
        yield* Effect.sleep("30 millis");
        yield* turn(2);
        yield* until(() => model().taken, "ada's seat");
        expect(model().refused).toEqual([]);

        // The seat is taken: grace's claim is refused, and the UI hears it.
        root.send(HallMessage.ClickedClaim({ who: "grace" }));
        yield* Effect.sleep("30 millis");
        yield* turn(2);
        yield* until(() => model().refused.length === 1, "grace's refusal");
        expect(model().refused).toEqual(["grace: Taken"]);

        yield* Scope.close(scope, Exit.void);
        expect(display.pending).toBe(0);
      })
  );
});

describe("a run with no bridge", () => {
  it.live(
    "ends at once, with a defect that names the canvas and says its game lists no View.plugin",
    () =>
      Effect.gen(function* () {
        const { display } = makeFrames();
        const scope = yield* Scope.make();
        const container = document.createElement("div");
        document.body.append(container);
        const root = yield* BrowserHost.mountEffect(
          HallPage,
          {},
          container
        ).pipe(Effect.provide(Driver.layer(display)), Scope.provide(scope));
        const model = () => root.model()!;
        state = () => ({ model: model(), pending: display.pending });

        root.send(HallMessage.ChangedBlind({ blind: true }));
        yield* until(() => model().ended.length === 1, "the blind run's end");
        expect(model().ended[0]).toContain(
          `The run on canvas "ui/Hall" has no bridge: its game lists no View.plugin`
        );
        // Nothing of it plays: no frame is asked for.
        expect(display.pending).toBe(0);

        yield* Scope.close(scope, Exit.void);
      })
  );
});

describe("Bridge.make", () => {
  it("names no entry as one of the bridge's own members", () => {
    const Named = Bridge.make("ui/Named", { Hud, Bonus });
    expect(Object.keys(Named).toSorted()).toEqual([
      "Bonus",
      "Hud",
      "layer",
      "layerOf",
    ]);
    // @ts-expect-error the bridge's own layer has the name
    Bridge.make("ui/Layered", { layer: Hud });
    // @ts-expect-error the protocol names no Jam
    expect(Named.Jam).toBeUndefined();
  });
});
