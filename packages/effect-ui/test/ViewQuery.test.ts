// @vitest-environment happy-dom
import { Component, Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { describe, expect, it } from "@effect/vitest";
import {
  Action,
  App,
  Driver,
  Field,
  Seed,
  Singleton,
  System,
  Test,
  View,
} from "arcadekit";
import { Effect, Exit, Schema, Scope } from "effect";
import type { Duration } from "effect";
import { AsyncResult } from "effect/reactivity";

import { Bridge, Canvas } from "../src/index.ts";

// --- a game that counts its ticks ---------------------------------------------------

const Hud = View.define("query/Hud", { ticks: 0, score: 0 });
const Bonus = Action.define("query/Bonus");

const Counter = Singleton.define(
  "query/Counter",
  { ticks: Field.i32, score: Field.i32 },
  { ticks: 0, score: 0 }
);

/** How many times the HUD was computed. */
let computed = 0;

const Count = App.define({
  plugins: [View.plugin],
  handlers: [
    Action.handler(Bonus, function* () {
      (yield* Singleton.Write(Counter)).score += 10;
    }),
  ],
  systems: [
    System.tick("query/Count", function* () {
      (yield* Singleton.Write(Counter)).ticks++;
    }),
    View.publish(Hud, function* () {
      computed++;
      const { ticks, score } = yield* Singleton.Read(Counter);
      return { ticks, score };
    }),
  ],
});

const Play = Bridge.make("query/Play", { Hud, Bonus });

/** How many runs the canvas started. */
let started = 0;

const Screen = Canvas.make("query/Screen", {
  bridge: Play,
  args: Schema.Struct({ seed: Schema.Number }),
  start: ({ seed }) =>
    Driver.start(Count, { hz: 60 }).pipe(
      Seed.withSeed(seed),
      Effect.tap(() => Effect.sync(() => started++))
    ),
  devices: (canvas) => ({
    target: canvas,
    window: new EventTarget(),
    gamepads: () => [],
  }),
});

// --- a component that keeps no view in its Model ------------------------------------

const HudMessage = UiSchema.TaggedEnum({ ClickedBonus: {} });

/** How many times each HUD was rendered, by its label. */
const rendered: Record<string, number> = {};

const hudView = (label: string, every?: Duration.Input) =>
  Html.component({
    name: `Hud-${label}`,
    model: Schema.Struct({}),
    message: HudMessage,
    queries: {
      hud: Play.Hud.query(every === undefined ? undefined : { every }),
    },
  }).make({
    init: () => ({}),
    update: { ClickedBonus: ($) => $.run(Play.Bonus.make()) },
    view: (h) => {
      rendered[label] = (rendered[label] ?? 0) + 1;
      return h.p.attr("data-hud", label).children(
        AsyncResult.match(h.queries.hud, {
          onInitial: () => `${label}: none`,
          onFailure: () => `${label}: failed`,
          // The value is the view's, typed, with nothing in the Model.
          onSuccess: ({ value }) => `${label}: ${value.ticks}/${value.score}`,
        })
      );
    },
  });

const text = (container: Element, label: string) =>
  container.querySelector(`[data-hud="${label}"]`)?.textContent ?? null;

const until = (holds: () => boolean, what: string, state: () => unknown) =>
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

const attached = () => {
  const container = document.createElement("div");
  document.body.append(container);
  return container;
};

describe("a view's query", () => {
  it.live(
    "gives a component the view's value, with nothing in its Model, and a Command still reaches the game",
    () =>
      Effect.gen(function* () {
        const game = yield* Test.make(Count).pipe(Seed.withSeed(1));
        const scope = yield* Scope.make();
        const container = attached();
        const root = yield* BrowserHost.mountEffect(
          Component.provide(hudView("a"), Play.layerOf(game.ui), {
            local: true,
          }),
          {},
          container
        ).pipe(Scope.provide(scope));
        const shown = () => text(container, "a");

        yield* until(() => shown() === "a: 0/0", "the first value", shown);
        for (let i = 0; i < 3; i++) {
          yield* game.step();
        }
        yield* until(() => shown() === "a: 3/0", "three ticks", shown);

        root.send(HudMessage.ClickedBonus());
        yield* Effect.sleep("30 millis");
        yield* game.step();
        yield* until(() => shown() === "a: 4/10", "the bonus", shown);

        yield* Scope.close(scope, Exit.void);
      }).pipe(Effect.scoped)
  );

  it.live(
    "follows the canvas: the view's initial value with no run, each run's values, and a new run's from its start",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        let now = 0;
        const turn = Effect.fnUntraced(function* (count: number) {
          for (let i = 0; i < count; i++) {
            yield* until(
              () => display.pending > 0,
              "a frame asked for",
              () => display.pending
            );
            display.frame(now);
            now += 1000 / 60;
          }
        });
        const RunMessage = UiSchema.TaggedEnum({
          ChangedRun: {
            run: Schema.NullOr(Schema.Struct({ seed: Schema.Number })),
          },
        });
        const Hudded = hudView("canvas");
        const PageView = Html.component({
          name: "Page",
          model: Schema.Struct({
            run: Schema.NullOr(Schema.Struct({ seed: Schema.Number })),
          }),
          message: RunMessage,
        }).make({
          init: () => ({ run: null }),
          update: { ChangedRun: ($, { run }) => $.evolve({ run }) },
          view: (h, model) =>
            h.div.children(
              h.canvas.onMount(
                Screen.mount({ run: model.run }).pipe(
                  Mount.map(() => Component.noop)
                )
              ),
              Hudded(h, {})
            ),
        });
        const scope = yield* Scope.make();
        const container = attached();
        const root = yield* BrowserHost.mountEffect(
          Component.provide(PageView, Play.layer, { local: true }),
          {},
          container
        ).pipe(Effect.provide(Driver.layer(display)), Scope.provide(scope));
        const shown = () => text(container, "canvas");

        // No run: the view's initial value.
        yield* until(() => shown() === "canvas: 0/0", "no run", shown);

        const from = started;
        const playing = (runs: number) =>
          until(
            () => started === from + runs && display.pending === 1,
            `run ${runs}`,
            () => ({ started, pending: display.pending })
          );
        root.send(RunMessage.ChangedRun({ run: { seed: 1 } }));
        yield* playing(1);
        yield* turn(5);
        yield* until(() => shown() === "canvas: 4/0", "the first run", shown);

        // Another run starts from its own first value.
        root.send(RunMessage.ChangedRun({ run: { seed: 2 } }));
        yield* playing(2);
        yield* turn(3);
        yield* until(() => shown() === "canvas: 2/0", "the second run", shown);

        // No run again: the initial value, not the last run's.
        root.send(RunMessage.ChangedRun({ run: null }));
        yield* until(() => shown() === "canvas: 0/0", "no run again", shown);

        yield* Scope.close(scope, Exit.void);
        expect(display.pending).toBe(0);
      })
  );

  it.live(
    "is one entry a root: a stage that replaces another is read, and of two stages side by side the first read is, where `watch` reads each its own",
    () =>
      Effect.gen(function* () {
        const a = yield* Test.make(Count).pipe(Seed.withSeed(1));
        const b = yield* Test.make(Count).pipe(Seed.withSeed(2));
        const Watched = UiSchema.TaggedEnum({
          ChangedHud: { ticks: Schema.Number },
        });
        // Reads the view both ways: `q` by its query, `w` by `watch`.
        const pair = (label: string, ui: View.Bridge<typeof Bonus>) =>
          Component.provide(
            Html.component({
              name: `Pair-${label}`,
              model: Schema.Struct({ ticks: Schema.Number }),
              message: Watched,
              queries: { hud: Play.Hud.query() },
            }).make({
              init: () => ({ ticks: -1 }),
              update: { ChangedHud: ($, { ticks }) => $.evolve({ ticks }) },
              subscriptions: () => [
                Play.Hud.watch(({ ticks }) => Watched.ChangedHud({ ticks })),
              ],
              view: (h, model) =>
                h.p.attr("data-hud", label).children(
                  AsyncResult.match(h.queries.hud, {
                    onInitial: () => "none",
                    onFailure: () => "failed",
                    onSuccess: ({ value }) => `q${value.ticks} w${model.ticks}`,
                  })
                ),
            }),
            Play.layerOf(ui),
            { local: true }
          );
        const PairA = pair("a", a.ui);
        const PairB = pair("b", b.ui);
        const Show = Schema.Literals(["a", "b", "both"]);
        const ShowMessage = UiSchema.TaggedEnum({ Changed: { show: Show } });
        const Both = Html.component({
          name: "Both",
          model: Schema.Struct({ show: Show }),
          message: ShowMessage,
        }).make({
          init: () => ({ show: "a" }),
          update: { Changed: ($, { show }) => $.evolve({ show }) },
          view: (h, model) =>
            h.div.children(
              model.show === "b" ? null : PairA(h, {}),
              model.show === "a" ? null : PairB(h, {})
            ),
        });
        const scope = yield* Scope.make();
        const container = attached();
        const root = yield* BrowserHost.mountEffect(Both, {}, container).pipe(
          Scope.provide(scope)
        );
        const shown = () => [text(container, "a"), text(container, "b")];

        // A view is computed while it is read: step once it is.
        yield* until(() => shown()[0] === "q0 w0", "stage a read", shown);
        for (let i = 0; i < 3; i++) {
          yield* a.step();
        }
        yield* until(() => shown()[0] === "q3 w3", "stage a", shown);

        // The page of stage a goes, and one of stage b comes, in one root:
        // the entry of stage a went with its last reader.
        root.send(ShowMessage.Changed({ show: "b" }));
        yield* until(() => shown()[1] === "q0 w0", "stage b read", shown);
        yield* b.step();
        yield* until(() => shown()[1] === "q1 w1", "stage b alone", shown);
        expect(shown()[0]).toBeNull();

        // Both at once: the query's one entry reads stage b, which read it
        // first, and `watch` reads each component's own stage.
        root.send(ShowMessage.Changed({ show: "both" }));
        yield* until(() => shown()[0] === "q1 w3", "stage a again", shown);
        yield* a.step();
        yield* b.step();
        yield* until(
          () => shown()[0] === "q2 w4" && shown()[1] === "q2 w2",
          "the entry of stage b, and each stage's own watch",
          shown
        );

        yield* Scope.close(scope, Exit.void);
      }).pipe(Effect.scoped)
  );

  it.live(
    "stops the game computing the view once its last reader is gone, while the stage lives",
    () =>
      Effect.gen(function* () {
        const game = yield* Test.make(Count).pipe(Seed.withSeed(1));
        const ShownMessage = UiSchema.TaggedEnum({
          Changed: { shown: Schema.Boolean },
        });
        const Lazy = hudView("lazy");
        const Page = Component.provide(
          Html.component({
            name: "LazyPage",
            model: Schema.Struct({ shown: Schema.Boolean }),
            message: ShownMessage,
          }).make({
            init: () => ({ shown: true }),
            update: { Changed: ($, { shown }) => $.evolve({ shown }) },
            view: (h, model) =>
              h.div.children(model.shown ? Lazy(h, {}) : null),
          }),
          Play.layerOf(game.ui),
          { local: true }
        );
        const scope = yield* Scope.make();
        const container = attached();
        const root = yield* BrowserHost.mountEffect(Page, {}, container).pipe(
          Scope.provide(scope)
        );
        const shown = () => text(container, "lazy");

        yield* until(() => shown() === "lazy: 0/0", "the first value", shown);
        const before = computed;
        yield* game.step();
        yield* game.step();
        yield* until(() => shown() === "lazy: 2/0", "two ticks", shown);
        expect(computed - before).toBe(2);

        root.send(ShownMessage.Changed({ shown: false }));
        yield* until(() => shown() === null, "the HUD gone", shown);
        yield* Effect.sleep("30 millis");
        const idle = computed;
        for (let i = 0; i < 3; i++) {
          yield* game.step();
        }
        expect(computed - idle).toBe(0);

        // A reader that comes back reads the game as it is.
        root.send(ShownMessage.Changed({ shown: true }));
        yield* until(() => shown() !== null, "the HUD back", shown);
        yield* Effect.sleep("30 millis");
        yield* game.step();
        yield* until(() => shown() === "lazy: 6/0", "the game now", shown);

        yield* Scope.close(scope, Exit.void);
      }).pipe(Effect.scoped)
  );

  it.live("reads at most one value a period with `every` in its args", () =>
    Effect.gen(function* () {
      const game = yield* Test.make(Count).pipe(Seed.withSeed(1));
      const scope = yield* Scope.make();
      const container = attached();
      yield* BrowserHost.mountEffect(
        Component.provide(
          hudView("slow", "200 millis"),
          Play.layerOf(game.ui),
          {
            local: true,
          }
        ),
        {},
        container
      ).pipe(Scope.provide(scope));
      const shown = () => text(container, "slow");
      yield* until(() => shown() === "slow: 0/0", "the first value", shown);
      const before = rendered.slow!;
      for (let i = 0; i < 10; i++) {
        yield* game.step();
        yield* Effect.sleep("10 millis");
      }
      // Ten values in 100 ms: none shown yet but the first.
      expect(rendered.slow! - before).toBeLessThanOrEqual(1);
      yield* until(() => shown() === "slow: 10/0", "the latest", shown);
      yield* Scope.close(scope, Exit.void);
    }).pipe(Effect.scoped)
  );
});
