// @vitest-environment happy-dom
import { Component, Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { describe, expect, it } from "@effect/vitest";
import {
  Action,
  App,
  Driver,
  Event,
  Field,
  Plugin,
  Singleton,
  System,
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

import { Arcade } from "../src/index.ts";

// --- a game, and what it tells the test -------------------------------------------

const Hud = View.define("ui/Hud", { ticks: 0, score: 0 });
const Scored = Event.define("ui/Scored", Schema.Struct({ score: Schema.Int }));
const Bonus = Action.define("ui/Bonus");
const Jam = Action.define("ui/Jam");
class Jammed extends Data.TaggedError("Jammed")<{}> {}

/** What the canvas's layer and the games opened, and what is open now. */
const open = { layers: 0, layersMade: 0, apps: 0, appsMade: 0, skies: 0 };
let frames = 0;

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
  frames++;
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

class Screen extends Arcade.Canvas<Screen>()("ui/Screen", {
  game: Catch,
  args: Schema.Struct({ seed: Schema.Number }),
  options: ({ seed }) => ({ hz: 60, seed }),
  layer: Paint.layer,
  // Devices of its own, which the test leaves alone.
  devices: (canvas) => ({
    target: canvas,
    window: new EventTarget(),
    gamepads: () => [],
  }),
  backdrop: { game: Sky, options: { hz: 60 } },
}) {}

// --- the component that owns the canvas -------------------------------------------

const Run = Schema.NullOr(Schema.Struct({ seed: Schema.Number }));

const Message = UiSchema.TaggedEnum({
  ChangedRun: { run: Run },
  ChangedPaused: { paused: Schema.Boolean },
  ChangedHud: { ticks: Schema.Number, score: Schema.Number },
  Scored: { score: Schema.Number },
  ClickedBonus: {},
  ClickedJam: {},
  FailedRun: { reason: Schema.String },
});

const Model = Schema.Struct({
  run: Run,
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
    ClickedBonus: ($) => $.run(Screen.send(Bonus)),
    ClickedJam: ($) => $.run(Screen.send(Jam)),
    FailedRun: ($, { reason }) =>
      $.evolve({ failures: (all) => [...all, reason] }),
  },
  subscriptions: () => [
    Screen.view("hud", Hud, (hud) => Message.ChangedHud(hud), {
      every: "40 millis",
    }),
    Screen.events("scored", Scored, ({ score }) => Message.Scored({ score })),
  ],
  view: (h, model) =>
    h.canvas.onMount(
      Screen.mount({ run: model.run, paused: model.paused }).pipe(
        Mount.map((cause) => Message.FailedRun({ reason: Cause.pretty(cause) }))
      )
    ),
});

const Match = Component.provide(MatchView, Screen.layer, { local: true });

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

describe("Arcade.Canvas", () => {
  it.live(
    "hosts runs on one canvas with one layer: a backdrop with no run, a run whose views, events and sends reach the UI, paused while the view says, replaced by the next, and all closed with the canvas",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        let now = 0;
        // Frames one at a time, as a page has them: the runs' loops ask for
        // the next on the UI's scheduler, after the frame before.
        const turn = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            yield* until(() => display.pending > 0, "a frame asked for");
            display.frame(now);
            now += 1000 / 60;
          }
        });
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
          frames,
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
        yield* until(() => frames === 3, "three frames drawn");

        // A run replaces the backdrop on the same canvas and layer.
        root.send(Message.ChangedRun({ run: { seed: 1 } }));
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
        const drawn = frames;
        yield* turn(30);
        yield* until(
          () => frames === drawn + 30,
          "30 frames drawn while paused"
        );
        expect(model().ticks).toBe(13);
        root.send(Message.ChangedPaused({ paused: false }));
        yield* Effect.sleep("50 millis");
        yield* turn(3);
        yield* until(() => model().ticks === 16, "ticks after the pause");

        // A new run: the old app is closed, the new one starts at 0, on the
        // same layer.
        root.send(Message.ChangedRun({ run: { seed: 2 } }));
        yield* until(
          () => open.appsMade === 2 && display.pending === 1,
          "the second run"
        );
        expect(open).toMatchObject({ apps: 1, layers: 1, layersMade: 1 });
        yield* turn(4);
        yield* until(() => model().ticks === 3, "the second run's HUD");
        expect(model().heard).toEqual([1]);

        // A run that fails is reported, and the canvas hosts the next.
        root.send(Message.ClickedJam());
        yield* Effect.sleep("50 millis");
        yield* turn(1);
        yield* until(() => model().failures.length === 1, "the failure");
        expect(model().failures[0]).toContain("Jammed");
        expect(open.apps).toBe(0);
        root.send(Message.ChangedRun({ run: { seed: 3 } }));
        yield* until(() => open.apps === 1, "the third run");
        expect(open.layersMade).toBe(1);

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
