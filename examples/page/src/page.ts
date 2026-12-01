/**
 * The page, built with Effect UI: a canvas that hosts the runs of the game,
 * the menu and the heads-up display.
 *
 * The Model says which run plays and whether it is paused, and the canvas
 * follows it. The views and events of the run reach the page as messages,
 * and its buttons act on the run through Commands. Nothing here holds the
 * app, and nothing runs an Effect by hand.
 */
import { Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Schema } from "effect";

import {
  Caught,
  HEIGHT,
  Hud,
  Menu,
  Quit,
  Start,
  TogglePause,
  WIDTH,
} from "./protocol.ts";
import { Stage } from "./stage.ts";

export const PageModel = Schema.Struct({
  /** The run on the canvas, by its seed, or none. */
  run: Schema.NullOr(Schema.Struct({ seed: Schema.Number })),
  /** How many runs were started: the next one's seed. */
  runs: Schema.Number,
  /** Whether the run is paused from the page: it stands still and draws on. */
  paused: Schema.Boolean,
  phase: Schema.Literals(["title", "playing", "paused"]),
  caught: Schema.Number,
  level: Schema.String,
  /** The stars of the last catch the run said. */
  catches: Schema.Number,
  failure: Schema.NullOr(Schema.String),
});

export const PageMessage = UiSchema.TaggedEnum({
  ClickedPlay: {},
  ClickedLeave: {},
  ClickedStart: {},
  ClickedTogglePause: {},
  ClickedQuit: {},
  ClickedHold: {},
  ChangedMenu: { phase: Schema.Literals(["title", "playing", "paused"]) },
  ChangedHud: { caught: Schema.Number, level: Schema.String },
  Caught: { stars: Schema.Number },
  FailedRun: { reason: Schema.String },
});

const PageView = Html.component({
  name: "Page",
  model: PageModel,
  message: PageMessage,
}).make({
  init: () => ({
    run: null,
    runs: 0,
    paused: false,
    phase: "title",
    caught: 0,
    level: "Absent",
    catches: 0,
    failure: null,
  }),
  update: {
    // A new run, with a seed of its own, on the same canvas.
    ClickedPlay: ($) =>
      $.evolve({
        run: { seed: $.model.runs + 1 },
        runs: (n) => n + 1,
        paused: false,
        catches: 0,
        failure: null,
      }),
    ClickedLeave: ($) => $.evolve({ run: null, phase: "title" }),
    // What the keys do, sent as the keys send it.
    ClickedStart: ($) => $.run(Stage.send(Start)),
    ClickedTogglePause: ($) => $.run(Stage.send(TogglePause)),
    ClickedQuit: ($) => $.run(Stage.send(Quit)),
    // The page's own pause: no tick, and the canvas still drawn.
    ClickedHold: ($) => $.evolve({ paused: (paused) => !paused }),
    ChangedMenu: ($, { phase }) => $.evolve({ phase }),
    ChangedHud: ($, { caught, level }) => $.evolve({ caught, level }),
    Caught: ($, { stars }) => $.evolve({ catches: stars }),
    FailedRun: ($, { reason }) => $.evolve({ failure: reason, run: null }),
  },
  subscriptions: ({ model }) =>
    model.run === null
      ? []
      : [
          Stage.view("menu", Menu, ({ phase }) =>
            PageMessage.ChangedMenu({ phase })
          ),
          // The display is read ten times a second at most: a page shows
          // what changes every frame on the canvas.
          Stage.view(
            "hud",
            Hud,
            ({ caught, level }) => PageMessage.ChangedHud({ caught, level }),
            { every: "100 millis" }
          ),
          Stage.events("caught", Caught, ({ stars }) =>
            PageMessage.Caught({ stars })
          ),
        ],
  view: (h, model) =>
    h.main.children(
      h.canvas
        .attr("width", String(WIDTH))
        .attr("height", String(HEIGHT))
        .onMount(
          Stage.mount({ run: model.run, paused: model.paused }).pipe(
            Mount.map((cause) =>
              PageMessage.FailedRun({ reason: Cause.pretty(cause) })
            )
          )
        ),
      h.div.class("bar").children(
        h.p
          .class("hud")
          .attr("data-testid", "hud")
          .children(
            model.run === null
              ? "No game"
              : model.level === "Loading"
                ? "Loading"
                : `Caught ${model.caught}`
          ),
        model.run === null
          ? h.nav.children(
              h.button.on("click", PageMessage.ClickedPlay()).children("Play")
            )
          : h.nav.children(
              model.phase === "title"
                ? h.button
                    .on("click", PageMessage.ClickedStart())
                    .children("Start")
                : h.button
                    .on("click", PageMessage.ClickedTogglePause())
                    .children(model.phase === "paused" ? "Resume" : "Pause"),
              model.phase === "title"
                ? null
                : h.button
                    .on("click", PageMessage.ClickedQuit())
                    .children("Quit"),
              h.button
                .on("click", PageMessage.ClickedHold())
                .children(model.paused ? "Go on" : "Hold"),
              h.button
                .on("click", PageMessage.ClickedPlay())
                .children("New game"),
              h.button.on("click", PageMessage.ClickedLeave()).children("Leave")
            )
      ),
      model.failure === null
        ? null
        : h.pre.attr("data-testid", "failure").children(model.failure)
    ),
});

/** The page, with a canvas of its own per instance. */
export const Page = Component.provide(PageView, Stage.layer, { local: true });
