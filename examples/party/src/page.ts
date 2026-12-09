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
 *
 * and, for a check that stops its relay, how long in milliseconds a room
 * tries to connect again to a relay that went, `&reconnectFor=2000`: the
 * kit's thirty seconds without it.
 */
import { Lobby, Room, Session } from "@arcadekit/net";
import { Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Cause, Effect, Option, Schema, Stream } from "effect";

import { Colors, Maps } from "./match.ts";
import { Play } from "./play.ts";
import { HEIGHT, WIDTH } from "./screen.ts";
import { Stage } from "./stage.ts";

export const PageModel = Schema.Struct({
  relay: Schema.String,
  queue: Schema.String,
  /** How long a room tries to connect again, in milliseconds, or none for the kit's. */
  reconnectFor: Schema.NullOr(Schema.Number),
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
  /** Whether the leader stopped looking, and waits for the matchmaker's word. */
  stopping: Schema.Boolean,
  /** Whether it has waited for that word a while, which the page then says. */
  unanswered: Schema.Boolean,
  leader: Schema.String,
  map: Schema.String,
  /** The room of the match the party plays, or none. */
  match: Schema.NullOr(Schema.String),
  last: Schema.String,
  members: Schema.Array(Schema.String),
  ready: Schema.Array(Schema.String),
  colors: Schema.Record(Schema.String, Schema.String),
  /** Why the last run ended: a sentence, or the whole cause of a bug. */
  failure: Schema.NullOr(
    Schema.Struct({ text: Schema.String, bug: Schema.Boolean })
  ),
});
export type PageModel = typeof PageModel.Type;

export const PageMessage = UiSchema.TaggedEnum({
  ClickedOpen: {},
  UpdatedCode: { value: Schema.String },
  ClickedJoin: {},
  ClickedLeave: {},
  ClickedStopLooking: {},
  ClickedMap: { map: Maps },
  ClickedColor: { color: Colors },
  ClickedReady: {},
  ChangedStatus: {
    code: Schema.String,
    phase: Schema.String,
    stopping: Schema.Boolean,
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
  EndedRun: { text: Schema.String, bug: Schema.Boolean },
  WaitedForMatchmaker: {},
});

/**
 * How long, in milliseconds, a party that stopped looking waits for the
 * matchmaker's word before the page says it waits for it. The party waits
 * for that word for as long as it takes, since a time limit would leave it
 * gathering while the other party plays the match it was put in.
 */
const SAY_UNANSWERED_AFTER = 2000;

/** The page's address says who plays, and where. */
const where = () => {
  const search = new URLSearchParams(location.search);
  // An empty `reconnectFor=` is none given: `Number("")` would make it 0.
  const reconnectFor = Number(search.get("reconnectFor") || Number.NaN);
  return {
    relay: search.get("relay") ?? "ws://localhost:8787",
    queue: search.get("queue") ?? "queue",
    reconnectFor:
      Number.isFinite(reconnectFor) && reconnectFor >= 0 ? reconnectFor : null,
    me: search.get("me") ?? `player-${Math.random().toString(36).slice(2, 6)}`,
  };
};

/**
 * Whether the page's relay is the address of one: a WebSocket's, `ws://` or
 * `wss://`. Another would be read from the page's own address, and lead
 * nowhere a player could see.
 */
const isRelay = (relay: string) =>
  URL.canParse(relay) && ["ws:", "wss:"].includes(new URL(relay).protocol);

/** What the page says of a relay's address that is not one. */
const notARelay = (relay: string) => ({
  text: `The relay's address, "${relay}", is not one: it begins with ws:// or wss://.`,
  bug: false,
});

/**
 * Where the party is: gathering, looking for a match, stopping looking
 * while the matchmaker withdraws its ticket, or playing one.
 */
const phaseOf = (model: PageModel) =>
  model.match !== null
    ? `playing ${model.match}`
    : model.phase !== "playing"
      ? model.phase
      : model.stopping
        ? "stopping looking"
        : "looking for a match";

/** The line that says where the player's game is. */
const says = (model: PageModel) =>
  model.code === ""
    ? `${model.me}: alone`
    : `${model.me}: party ${model.code}, ${model.members.join(" and ")}, ${phaseOf(model)}${model.ready.length > 0 ? `, ready: ${model.ready.join(" and ")}` : ""}`;

/**
 * What a gathering party waits for before the lobby begins a match, in the
 * order the lobby asks it: a friend, the map, a color from each member, and
 * each member ready. Ready says nothing of what is missing: the lobby takes
 * it, and begins once nothing is. A party that stopped looking waits for the
 * matchmaker's word, which the page says once it has waited a while.
 */
const waits = (model: PageModel) => {
  if (model.phase === "playing") {
    return model.match === null && model.stopping && model.unanswered
      ? "Waiting for the matchmaker to answer."
      : "";
  }
  if (model.members.length < 2) {
    return "Waiting for a friend to join by the code.";
  }
  if (model.map === "") {
    return "Waiting for the leader to set the map.";
  }
  const unpicked = model.members.filter((name) => !(name in model.colors));
  if (unpicked.length > 0) {
    return `Waiting for ${unpicked.join(" and ")} to pick a color.`;
  }
  const unready = model.members.filter((name) => !model.ready.includes(name));
  return unready.length > 0
    ? `Waiting for ${unready.join(" and ")} to be ready.`
    : "";
};

/**
 * Why a run ended, as the page says it. A party that ended, its leader gone
 * or the party gone from this player, a join the party refused, and a relay
 * that can't be reached or closed the way to it, for the party's room or the
 * matchmaker's, are what a player meets, each said in a sentence. Anything
 * else is a bug, and the page shows its whole cause.
 */
const why = (cause: Cause.Cause<unknown>, relay: string) => {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  if (
    cause.reasons.length === 0 ||
    error instanceof Session.AwayTooLong ||
    error instanceof Session.Dropped
  ) {
    return { text: "The party ended.", bug: false };
  }
  if (error instanceof Session.JoinRefused) {
    const full =
      Schema.is(Lobby.Refused)(error.refusal) &&
      error.refusal.reason === "too many";
    return {
      text: full ? "The party is full." : "The party did not let you in.",
      bug: false,
    };
  }
  if (error instanceof Room.Closed) {
    return {
      text:
        error.reason !== ""
          ? `The relay at ${relay} turned this player away: ${error.reason}.`
          : error.code === 1006
            ? `The relay at ${relay} can't be reached, or the connection to it was lost.`
            : `The relay at ${relay} closed the connection to it (code ${error.code}).`,
      bug: false,
    };
  }
  return { text: Cause.pretty(cause), bug: true };
};

const PageView = Html.component({
  name: "Page",
  model: PageModel,
  message: PageMessage,
}).make({
  init: () => {
    const at = where();
    return {
      ...at,
      run: { join: null, count: 0 },
      typed: "",
      code: "",
      phase: "gathering",
      stopping: false,
      unanswered: false,
      leader: "",
      map: "",
      match: null,
      last: "",
      members: [],
      ready: [],
      colors: {},
      failure: isRelay(at.relay) ? null : notARelay(at.relay),
    };
  },
  update: {
    // With no relay, the player plays alone, and the page says why. Another
    // try says nothing of why the one before ended.
    ClickedOpen: ($) =>
      isRelay($.model.relay)
        ? $.evolve({ failure: null }).run(Play.GoOnline.make())
        : $.evolve({ failure: notARelay($.model.relay) }),
    UpdatedCode: ($, { value }) => $.evolve({ typed: value }),
    // Another run on the canvas: the player leaves its own game for its
    // friend's, as it is now.
    ClickedJoin: ($) =>
      isRelay($.model.relay)
        ? $.evolve({
            run: { join: $.model.typed.trim(), count: $.model.run.count + 1 },
            failure: null,
          })
        : $.evolve({ failure: notARelay($.model.relay) }),
    ClickedLeave: ($) =>
      $.evolve({ run: { join: null, count: $.model.run.count + 1 } }),
    ClickedStopLooking: ($) => $.run(Play.StopLooking.make()),
    ClickedMap: ($, { map }) => $.run(Play.Set.make({ map })),
    ClickedColor: ($, { color }) => $.run(Play.Pick.make({ color })),
    ClickedReady: ($) => $.run(Play.Ready.make()),
    ChangedStatus: ($, status) =>
      $.evolve({
        ...status,
        unanswered: status.stopping && $.model.unanswered,
      }),
    ChangedLobby: ($, lobby) => $.evolve(lobby),
    // A party that ended, or a join that was refused: the player plays its
    // own game again.
    EndedRun: ($, failure) =>
      $.evolve({
        failure,
        run: { join: null, count: $.model.run.count + 1 },
        code: "",
        match: null,
        stopping: false,
        unanswered: false,
        members: [],
        ready: [],
      }),
    WaitedForMatchmaker: ($) => $.evolve({ unanswered: $.model.stopping }),
  },
  subscriptions: ($) => [
    // A while after the party stopped looking, unless the matchmaker has
    // answered by then.
    $.model.stopping &&
      $.model.match === null &&
      Subscription.make(
        "unanswered",
        Stream.fromEffect(
          Effect.as(
            Effect.sleep(SAY_UNANSWERED_AFTER),
            PageMessage.WaitedForMatchmaker()
          )
        )
      ),
    Play.Status.watch(({ code, phase, stopping, leader, map, match, last }) =>
      PageMessage.ChangedStatus({
        code,
        phase,
        stopping,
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
              reconnectFor: model.reconnectFor,
              me: model.me,
              join: model.run.join,
              count: model.run.count,
            },
          }).pipe(
            Mount.map((cause) => PageMessage.EndedRun(why(cause, model.relay)))
          )
        ),
      h.p.attr("data-testid", "status").children(says(model)),
      model.code !== "" && waits(model) !== ""
        ? h.p.attr("data-testid", "waiting").children(waits(model))
        : null,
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
            model.leader === model.me &&
              model.phase === "playing" &&
              model.match === null &&
              !model.stopping
              ? h.button
                  .on("click", PageMessage.ClickedStopLooking())
                  .children("Stop looking")
              : null,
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
        : (model.failure.bug ? h.pre : h.p)
            .attr("data-testid", "failure")
            .children(model.failure.text)
    ),
});

/** The page, with a stage of its own per instance. */
export const Page = Component.provide(PageView, Play.layer, { local: true });
