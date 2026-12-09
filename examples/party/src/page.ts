/**
 * The page, built with Effect UI: the canvas, and the menu of the party.
 *
 * The Model says which run plays, the player's own game or a friend's by its
 * code, and the canvas follows it. What the party's game shows reaches the
 * page as messages through its bridge, and its buttons send the game's
 * actions through Commands. The relay, the matchmaker's room and the
 * player's name come from the page's address:
 *
 *   /?me=ada&relay=ws://localhost:8787&queue=queue
 */
import { Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Schema } from "effect";

import { Colors, Maps } from "./match.ts";
import { Play } from "./play.ts";
import { HEIGHT, WIDTH } from "./screen.ts";
import { Stage } from "./stage.ts";

export const PageModel = Schema.Struct({
  relay: Schema.String,
  queue: Schema.String,
  me: Schema.String,
  /** The run on the canvas: the code of the party joined, or none, and how many runs were started. */
  run: Schema.Struct({
    join: Schema.NullOr(Schema.String),
    count: Schema.Number,
  }),
  /** The code typed to join a friend's party. */
  typed: Schema.String,
  code: Schema.String,
  phase: Schema.String,
  leader: Schema.String,
  map: Schema.String,
  /** The room of the match the party plays, or none. */
  match: Schema.NullOr(Schema.String),
  last: Schema.String,
  members: Schema.Array(Schema.String),
  ready: Schema.Array(Schema.String),
  colors: Schema.Record(Schema.String, Schema.String),
  failure: Schema.NullOr(Schema.String),
});
export type PageModel = typeof PageModel.Type;

export const PageMessage = UiSchema.TaggedEnum({
  ClickedOpen: {},
  UpdatedCode: { value: Schema.String },
  ClickedJoin: {},
  ClickedLeave: {},
  ClickedMap: { map: Maps },
  ClickedColor: { color: Colors },
  ClickedReady: {},
  ChangedStatus: {
    code: Schema.String,
    phase: Schema.String,
    leader: Schema.String,
    map: Schema.String,
    match: Schema.NullOr(Schema.String),
    last: Schema.String,
  },
  ChangedLobby: {
    members: Schema.Array(Schema.String),
    ready: Schema.Array(Schema.String),
    colors: Schema.Record(Schema.String, Schema.String),
  },
  EndedRun: { reason: Schema.String },
});

/** The page's address says who plays, and where. */
const where = () => {
  const search = new URLSearchParams(location.search);
  return {
    relay: search.get("relay") ?? "ws://localhost:8787",
    queue: search.get("queue") ?? "queue",
    me: search.get("me") ?? `player-${Math.random().toString(36).slice(2, 6)}`,
  };
};

/** The line that says where the player's game is. */
const says = (model: PageModel) =>
  model.code === ""
    ? `${model.me}: alone`
    : `${model.me}: party ${model.code}, ${model.members.join(" and ")}, ${model.match === null ? model.phase : `playing ${model.match}`}${model.ready.length > 0 ? `, ready: ${model.ready.join(" and ")}` : ""}`;

const PageView = Html.component({
  name: "Page",
  model: PageModel,
  message: PageMessage,
}).make({
  init: () => ({
    ...where(),
    run: { join: null, count: 0 },
    typed: "",
    code: "",
    phase: "gathering",
    leader: "",
    map: "",
    match: null,
    last: "",
    members: [],
    ready: [],
    colors: {},
    failure: null,
  }),
  update: {
    ClickedOpen: ($) => $.run(Play.GoOnline.make()),
    UpdatedCode: ($, { value }) => $.evolve({ typed: value }),
    // Another run on the canvas: the player leaves its own game for its
    // friend's, as it is now.
    ClickedJoin: ($) =>
      $.evolve({
        run: { join: $.model.typed.trim(), count: $.model.run.count + 1 },
        failure: null,
      }),
    ClickedLeave: ($) =>
      $.evolve({ run: { join: null, count: $.model.run.count + 1 } }),
    ClickedMap: ($, { map }) => $.run(Play.Set.make({ map })),
    ClickedColor: ($, { color }) => $.run(Play.Pick.make({ color })),
    ClickedReady: ($) => $.run(Play.Ready.make()),
    ChangedStatus: ($, status) => $.evolve(status),
    ChangedLobby: ($, lobby) => $.evolve(lobby),
    // A party that ended, or a join that was refused: the player plays its
    // own game again.
    EndedRun: ($, { reason }) =>
      $.evolve({
        failure: reason === "" ? "The party ended." : reason,
        run: { join: null, count: $.model.run.count + 1 },
        code: "",
        match: null,
        members: [],
        ready: [],
      }),
  },
  subscriptions: () => [
    Play.Status.watch(({ code, phase, leader, map, match, last }) =>
      PageMessage.ChangedStatus({
        code,
        phase,
        leader,
        map,
        match: match?.room ?? null,
        last,
      })
    ),
    Play.Lobby.watch(({ members, ready, picks }) =>
      PageMessage.ChangedLobby({
        members,
        ready,
        colors: Object.fromEntries(
          Object.entries(picks).map(([who, { color }]) => [who, color])
        ),
      })
    ),
  ],
  view: (h, model) =>
    h.main.children(
      h.canvas
        .attr("width", String(WIDTH))
        .attr("height", String(HEIGHT))
        .onMount(
          Stage.mount({
            run: {
              relay: model.relay,
              queue: model.queue,
              me: model.me,
              join: model.run.join,
              count: model.run.count,
            },
          }).pipe(
            Mount.map((cause) =>
              PageMessage.EndedRun({ reason: Cause.pretty(cause) })
            )
          )
        ),
      h.p.attr("data-testid", "status").children(says(model)),
      model.code === "" && model.run.join === null
        ? h.nav.children(
            h.button
              .on("click", PageMessage.ClickedOpen())
              .children("Open a party"),
            h.input
              .attr("aria-label", "Party code")
              .value(model.typed)
              .on("input", ({ value }) => PageMessage.UpdatedCode({ value })),
            h.button.on("click", PageMessage.ClickedJoin()).children("Join")
          )
        : h.nav.children(
            ...(model.leader === model.me
              ? Maps.literals.map((map) =>
                  h.button
                    .attr("aria-pressed", model.map === map ? "true" : "false")
                    .on("click", PageMessage.ClickedMap({ map }))
                    .children(map)
                )
              : []),
            ...Colors.literals.map((color) =>
              h.button
                .attr(
                  "aria-pressed",
                  model.colors[model.me] === color ? "true" : "false"
                )
                .on("click", PageMessage.ClickedColor({ color }))
                .children(color)
            ),
            h.button.on("click", PageMessage.ClickedReady()).children("Ready"),
            model.run.join === null
              ? null
              : h.button
                  .on("click", PageMessage.ClickedLeave())
                  .children("Leave the party")
          ),
      model.last === ""
        ? null
        : h.p.attr("data-testid", "last").children(model.last),
      model.failure === null
        ? null
        : h.pre.attr("data-testid", "failure").children(model.failure)
    ),
});

/** The page, with a stage of its own per instance. */
export const Page = Component.provide(PageView, Play.layer, { local: true });
