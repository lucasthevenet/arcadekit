// @vitest-environment happy-dom
import { Room, Session } from "@arcadekit/net";
import { Component, Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { afterEach, describe, expect, it, vi } from "@effect/vitest";
import {
  App,
  Driver,
  Field,
  Plugin,
  Seed,
  Singleton,
  System,
  View,
} from "arcadekit";
import * as Browser from "arcadekit/Browser/Browser";
import { Cause, Effect, Exit, Schema, Scope } from "effect";

import { makeWorkers } from "../../arcadekit/test/page.ts";
import { Bridge, Canvas } from "../src/index.ts";

const Hud = View.define("awake/Hud", { beats: 0 });
const Table = Singleton.define(
  "awake/Table",
  { beats: Field.i32 },
  { beats: 0 }
);
const Raid = App.define({
  plugins: [
    View.plugin,
    Plugin.make("awake/Rules", {
      systems: [
        System.tick("awake/Beat", function* () {
          (yield* Singleton.Write(Table)).beats++;
        }),
        View.publish(Hud, function* () {
          return { beats: (yield* Singleton.Read(Table)).beats };
        }),
      ],
    }),
  ],
});

const hub = Room.makeHub();
const Play = Bridge.make("awake/Play", { Hud });
// A solo run follows the page as the UI does. A session plays on while the
// page is hidden: its start gives it a display of its own.
const Stage = Canvas.make("awake/Stage", {
  bridge: Play,
  args: Schema.Struct({ coop: Schema.Boolean }),
  start: ({ coop }) =>
    coop
      ? Driver.start(
          Effect.flatMap(
            Session.make(Raid, { me: "ada", others: [], hz: 60 }).pipe(
              Seed.withSeed(1)
            ),
            (session) =>
              Effect.gen(function* () {
                // In the run's scope: a run that ends leaves the room.
                const room = yield* hub.join("ada");
                return yield* Session.connect(
                  session,
                  yield* room.channel("game")
                );
              })
          )
        ).pipe(Effect.provide(Browser.layerDisplay({ whenHidden: "play" })))
      : Driver.start(Raid, { hz: 60 }).pipe(Seed.withSeed(1)),
  devices: (canvas) => ({
    target: canvas,
    window: new EventTarget(),
    gamepads: () => [],
  }),
});

const Message = UiSchema.TaggedEnum({
  ChangedRun: { coop: Schema.Boolean },
  ChangedHud: { beats: Schema.Number },
  Ended: { reason: Schema.String },
});
const AwakeView = Html.component({
  name: "Awake",
  model: Schema.Struct({
    run: Schema.NullOr(Schema.Struct({ coop: Schema.Boolean })),
    beats: Schema.Number,
    ended: Schema.Array(Schema.String),
  }),
  message: Message,
}).make({
  init: () => ({ run: null, beats: 0, ended: [] }),
  update: {
    ChangedRun: ($, { coop }) => $.evolve({ run: { coop }, beats: 0 }),
    ChangedHud: ($, { beats }) => $.evolve({ beats }),
    Ended: ($, { reason }) =>
      $.evolve({ ended: (ended) => [...ended, reason] }),
  },
  subscriptions: () => [
    Play.Hud.watch(({ beats }) => Message.ChangedHud({ beats })),
  ],
  view: (h, model) =>
    h.canvas.onMount(
      Stage.mount({ run: model.run }).pipe(
        Mount.map((cause) => Message.Ended({ reason: Cause.pretty(cause) }))
      )
    ),
});
const Page = Component.provide(AwakeView, Play.layer, { local: true });

/** Says the document is hidden or shown, and tells whoever watches it. */
const setHidden = (hidden: boolean): void => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  document.dispatchEvent(new Event("visibilitychange"));
};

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

describe("a run that its start gives the page's display alone", () => {
  afterEach(() => {
    setHidden(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.live(
    "steps on a worker's timer while the page is hidden, and asks nothing of the display around the UI, which a solo run on the same canvas follows",
    () =>
      Effect.gen(function* () {
        const workers = makeWorkers();
        // The display around the UI, which the test never advances.
        const display = Driver.makeManualDisplay();
        const scope = yield* Scope.make();
        const container = document.createElement("div");
        document.body.append(container);
        const root = yield* BrowserHost.mountEffect(Page, {}, container).pipe(
          Effect.provide(Driver.layer(display)),
          Scope.provide(scope)
        );
        const model = () => root.model()!;
        state = () => ({
          model: model(),
          pending: display.pending,
          workers: workers.made.length,
        });

        // A solo run asks the display around the UI for its frames.
        root.send(Message.ChangedRun({ coop: false }));
        yield* until(() => display.pending === 1, "the solo run's frame");
        expect(workers.made).toHaveLength(0);

        // The session asks the page's repaints for its frames while it is
        // shown, and nothing of the display around the UI.
        root.send(Message.ChangedRun({ coop: true }));
        yield* until(() => model().beats > 3, "the session's beats");
        expect(display.pending).toBe(0);
        const [worker] = workers.made;
        expect(worker!.every).toBeUndefined();

        // Hidden, the worker's timer calls its frames.
        setHidden(true);
        expect(worker!.every).toBe(1000 / 60);
        // A repaint asked for before the page hid still comes. After it,
        // nothing steps the session but the worker.
        yield* Effect.sleep("40 millis");
        const hidden = model().beats;
        yield* Effect.sleep("40 millis");
        expect(model().beats).toBe(hidden);
        for (let i = 0; i < 10; i++) {
          worker!.fire();
          yield* Effect.sleep("5 millis");
        }
        yield* until(() => model().beats > hidden, "beats while hidden");
        expect(display.pending).toBe(0);
        expect(model().ended).toEqual([]);

        // The canvas goes, and the session with it: the worker is stopped.
        yield* Scope.close(scope, Exit.void);
        expect(worker!.terminated).toBe(true);
        expect(display.pending).toBe(0);
      })
  );
});
