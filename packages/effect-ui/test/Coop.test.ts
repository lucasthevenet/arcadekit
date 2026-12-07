// @vitest-environment happy-dom
import { Drift, Hub, Room, Session } from "@arcadekit/net";
import { Component, Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import {
  Action,
  App,
  Driver,
  Field,
  Plugin,
  Save,
  Seed,
  Singleton,
  System,
  View,
} from "arcadekit";
import {
  Cause,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Schema,
  Scope,
  Stream,
} from "effect";

import { Bridge, Canvas } from "../src/index.ts";

// --- the rules: a beat that every peer counts, held by an action of the game ------

const Hud = View.define("coop/Hud", {
  beats: 0,
  held: false,
  ada: 0,
  grace: 0,
});
const Tap = Action.define("coop/Tap");
const Hold = Action.define("coop/Hold");
const Stray = Action.define("coop/Stray");

const Table = Singleton.define(
  "coop/Table",
  { beats: Field.i32, held: Field.i32, ada: Field.i32, grace: Field.i32 },
  { beats: 0, held: 0, ada: 0, grace: 0 }
);

const Rules = Plugin.make("coop/Rules", {
  handlers: [
    Action.handler(Tap, function* (_, { from }) {
      const table = yield* Singleton.Write(Table);
      if (from === "ada") {
        table.ada++;
      } else {
        table.grace++;
      }
    }),
    // The rules' pause: every peer applies it on the same tick.
    Action.handler(Hold, function* () {
      const table = yield* Singleton.Write(Table);
      table.held = table.held === 1 ? 0 : 1;
    }),
  ],
  systems: [
    System.tick("coop/Beat", function* () {
      const table = yield* Singleton.Write(Table);
      if (table.held === 0) {
        table.beats++;
      }
    }),
    View.publish(Hud, function* () {
      const { beats, held, ada, grace } = yield* Singleton.Read(Table);
      return { beats, held: held === 1, ada, grace };
    }),
  ],
});
const Raid = App.define({ plugins: [View.plugin, Rules] });

// --- the page's own: where a peer's room comes from --------------------------------

/** The room's network, which the page provides around its components. */
class Net extends Context.Service<Net, Hub.Hub>()("coop/Net") {}

/** What the canvas's layer made, as a renderer would be: once per canvas. */
const made = { layers: 0 };
class Paint extends Context.Service<
  Paint,
  { readonly canvas: HTMLCanvasElement }
>()("coop/Paint") {
  static readonly layer = (canvas: HTMLCanvasElement) =>
    Layer.effect(
      Paint,
      Effect.sync(() => {
        made.layers++;
        return { canvas };
      })
    );
}

// The UI's side of the rules, whoever runs them.
const Play = Bridge.make("coop/Play", { Hud, Tap, Hold });

/** What names a run on the page's canvas: a game alone, or one of a room. */
const Run = Schema.Union([
  Schema.TaggedStruct("Solo", { seed: Schema.Number }),
  Schema.TaggedStruct("Coop", {
    me: Schema.String,
    others: Schema.Array(Schema.String),
    seed: Schema.Number,
  }),
]);

// One canvas: a solo run of the game, and a co-op run of the same game.
const Stage = Canvas.make("coop/Stage", {
  bridge: Play,
  args: Run,
  start: (run) => {
    switch (run._tag) {
      case "Solo":
        return Driver.start(Raid, { hz: 60 }).pipe(Seed.withSeed(run.seed));
      case "Coop":
        // The session, connected to a channel of its room, as `Driver.start`
        // takes it. The room is the run's: it is left when the run ends.
        return Driver.start(
          Effect.gen(function* () {
            const hub = yield* Net;
            const session = yield* Session.make(Raid, {
              me: run.me,
              others: run.others,
              hz: 60,
              ahead: 0,
            }).pipe(Seed.withSeed(run.seed));
            const room = yield* hub.join(run.me);
            return yield* Session.connect(
              session,
              yield* room.channel("coop/Raid"),
              { awayFor: 300 }
            );
          })
        );
      default:
        return run satisfies never;
    }
  },
  layer: Paint.layer,
  devices: (canvas) => ({
    target: canvas,
    window: new EventTarget(),
    gamepads: () => [],
  }),
});

// --- the component -----------------------------------------------------------------

const Message = UiSchema.TaggedEnum({
  ChangedRun: { run: Schema.NullOr(Run) },
  ChangedHud: {
    beats: Schema.Number,
    held: Schema.Boolean,
    ada: Schema.Number,
    grace: Schema.Number,
  },
  ChangedAway: { away: Schema.Array(Schema.String) },
  ClickedTap: {},
  ClickedHold: {},
  Ended: { why: Schema.String },
});

const MatchView = Html.component({
  name: "Coop",
  model: Schema.Struct({
    run: Schema.NullOr(Run),
    beats: Schema.Number,
    held: Schema.Boolean,
    ada: Schema.Number,
    grace: Schema.Number,
    away: Schema.Array(Schema.String),
    ended: Schema.NullOr(Schema.String),
  }),
  message: Message,
}).make({
  init: () => ({
    run: null,
    beats: 0,
    held: false,
    ada: 0,
    grace: 0,
    away: [],
    ended: null,
  }),
  update: {
    ChangedRun: ($, { run }) => $.evolve({ run }),
    ChangedHud: ($, hud) => $.evolve(hud),
    ChangedAway: ($, { away }) => $.evolve({ away }),
    ClickedTap: ($) => $.run(Play.Tap.make()),
    // The pause is the rules': an action, as any other.
    ClickedHold: ($) => $.run(Play.Hold.make()),
    Ended: ($, { why }) => $.evolve({ ended: why, run: null }),
  },
  subscriptions: ({ model }) =>
    model.run === null
      ? []
      : [
          Play.Hud.watch((hud) => Message.ChangedHud(hud)),
          // What is the connection's, not the game's: who the room waits for.
          Stage.follow(
            "away",
            ({ app }) =>
              "away" in app
                ? Stream.tick("20 millis").pipe(
                    Stream.map(() => app.away.join(",")),
                    Stream.changes
                  )
                : Stream.empty,
            (away) =>
              Message.ChangedAway({ away: away === "" ? [] : away.split(",") })
          ),
        ],
  view: (h, model) =>
    h.canvas.onMount(
      Stage.mount({ run: model.run }).pipe(
        Mount.map((cause) =>
          Message.Ended({
            why: Option.match(Cause.findErrorOption(cause), {
              onNone: () => Cause.pretty(cause),
              onSome: (error) => error._tag,
            }),
          })
        )
      )
    ),
});
const Match = Component.provide(MatchView, Play.layer, { local: true });

// --- the test ------------------------------------------------------------------------

let state: () => unknown = () => undefined;
const until = (holds: () => boolean, what: string) =>
  Effect.gen(function* () {
    for (let waited = 0; !holds(); waited += 5) {
      if (waited > 2000) {
        return yield* Effect.die(
          new Error(`Waited for ${what}. ${JSON.stringify(state())}`)
        );
      }
      yield* Effect.sleep("5 millis");
    }
  });

/** What a mount requires, and what it hands the view. */
type Needs<M> = M extends Mount.Issued<infer _A, infer R, infer _N> ? R : never;
type Ends<M> =
  M extends Mount.Issued<Cause.Cause<infer E>, infer _R, infer _N> ? E : never;

describe("a canvas that plays a solo run, then a co-op run", () => {
  it.live(
    "plays both on one canvas and one layer: an action from one page is applied on both, the rules hold both games, the UI hears who the room waits for, and the run ends with SessionAwayTooLong through the mount",
    () =>
      Effect.gen(function* () {
        const display = Driver.makeManualDisplay();
        const hub = Hub.make();
        let now = 0;
        const scope = yield* Scope.make();
        const page = Effect.fnUntraced(function* () {
          const container = document.createElement("div");
          document.body.append(container);
          return yield* BrowserHost.mountEffect(Match, {}, container).pipe(
            Effect.provide(Driver.layer(display)),
            Effect.provideService(Net, hub),
            Scope.provide(scope)
          );
        });
        const ada = yield* page();
        const grace = yield* page();
        state = () => ({
          ada: ada.model(),
          grace: grace.model(),
          pending: display.pending,
        });
        // Frames for every run that asks, `loops` of them.
        const turn = Effect.fnUntraced(function* (count: number, loops = 2) {
          for (let i = 0; i < count; i++) {
            yield* until(() => display.pending >= loops, "frames asked for");
            display.frame(now);
            now += 1000 / 60;
            yield* Effect.sleep("2 millis");
          }
        });

        // Ada plays alone first, on the canvas her co-op run will play on.
        ada.send(Message.ChangedRun({ run: { _tag: "Solo", seed: 3 } }));
        yield* turn(20, 1);
        yield* until(() => ada.model()!.beats > 5, "ada's solo run");
        expect(made.layers).toBe(2);

        ada.send(
          Message.ChangedRun({
            run: { _tag: "Coop", me: "ada", others: ["grace"], seed: 7 },
          })
        );
        grace.send(
          Message.ChangedRun({
            run: { _tag: "Coop", me: "grace", others: ["ada"], seed: 7 },
          })
        );
        yield* until(
          () => ada.model()!.beats < 5,
          "the co-op run in the solo's place"
        );
        // Both sessions tick, in lockstep.
        yield* turn(30);
        yield* until(
          () => ada.model()!.beats > 5 && grace.model()!.beats > 5,
          "both peers to count beats"
        );

        // An action sent from ada's page is applied on both peers.
        ada.send(Message.ClickedTap());
        yield* Effect.sleep("30 millis");
        yield* turn(20);
        yield* until(
          () => ada.model()!.ada === 1 && grace.model()!.ada === 1,
          "ada's tap on both pages"
        );

        // The pause is the rules': sent from grace's page, it holds both.
        grace.send(Message.ClickedHold());
        yield* Effect.sleep("30 millis");
        yield* turn(20);
        yield* until(
          () => ada.model()!.held && grace.model()!.held,
          "the hold on both pages"
        );
        const held = ada.model()!.beats;
        yield* turn(20);
        yield* Effect.sleep("30 millis");
        expect(ada.model()!.beats).toBe(held);
        expect(grace.model()!.beats).toBe(held);
        grace.send(Message.ClickedHold());
        yield* Effect.sleep("30 millis");
        yield* turn(20);
        yield* until(() => ada.model()!.beats > held, "the game to go on");

        // Grace's socket drops: ada's page hears who the room waits for,
        // then an end that is the connection's, not the game's.
        hub.disconnect("grace");
        yield* turn(4);
        yield* until(() => ada.model()!.away.includes("grace"), "grace away");
        for (let i = 0; i < 60 && ada.model()!.ended === null; i++) {
          yield* turn(1, 1);
        }
        yield* until(() => ada.model()!.ended !== null, "ada's run to end");
        expect(ada.model()!.ended).toBe("SessionAwayTooLong");
        expect(ada.model()!.run).toBeNull();
        // The solo run, the co-op run and what comes after: one layer a canvas.
        expect(made.layers).toBe(2);

        yield* Scope.close(scope, Exit.void);
        expect(display.pending).toBe(0);
      })
  );

  it("types the canvas by what its start makes", () => {
    // A bridge has a member for each entry of its protocol, and no other.
    // @ts-expect-error the protocol names no Stray
    expect(Play.Stray).toBeUndefined();
    // A canvas plays only a game that handles every action of its bridge.
    const Strays = Bridge.make("coop/Strays", { Hud, Stray });
    Canvas.make("coop/StrayStage", {
      bridge: Strays,
      args: Schema.Struct({}),
      // @ts-expect-error the game has no handler for Stray
      start: () => Driver.start(Raid, { hz: 60 }),
    });
    type Mounted = ReturnType<typeof Stage.mount>;
    // What `start` needs, the mount requires, beside the stage.
    expectTypeOf<Needs<Mounted>>().toEqualTypeOf<
      Net | Bridge.Stage<"coop/Play">
    >();
    // What a session's run ends with, the mount hands the view. A solo run
    // of the game ends with nothing of its own.
    expectTypeOf<Ends<Mounted>>().toEqualTypeOf<
      | Drift.Unlike
      | Drift.Drifted
      | Session.AwayTooLong
      | Room.Closed
      | Save.Refused
    >();
  });
});
