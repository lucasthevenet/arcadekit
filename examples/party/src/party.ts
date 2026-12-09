/**
 * The page's own game, which its player plays from the first frame, with
 * no room: a menu, and the party it gathers. It is a session from its first
 * tick, `Session.alone`, so going online is opening it: the game goes on as
 * it was, now open to friends on a room named by a code.
 *
 * Who is in the party, what each picked, the map and who is ready are the
 * lobby's, `Lobby.plugin`. Once every member is ready the lobby begins a
 * match, and the leader asks the matchmaker for one. Each plays the match in
 * another room, while the party's stays open, and the leader's `Back`
 * gathers the party again once the match is over.
 *
 * Two games, not one. This one lasts as long as the party: its leader hosts
 * it, and its friends join it by the code. A match is a game of its own,
 * `Match`, in a room of its own, which a referee under Node orders. One game
 * for both would have the leader's page order the match, which would end as
 * that page closes, and would carry the party's lobby into every match.
 *
 * Every member learns where the match plays at the same moment: what the
 * matchmaker hands the leader is state of this game, set by the leader's
 * `Found` on one tick, so each member reads it on that tick of the party's
 * game, and joins the match once that tick is final for it. A message to
 * each would reach each at its own moment, and none that came in later.
 *
 * A member that drops, its page closed or its network gone, leaves its
 * runner standing in the match: in its first five seconds the race waits
 * for every runner, and after that goes on without it. It comes back to the
 * party by the code, under its name, and the party's game it is handed as it
 * comes in says where its match plays, so it joins the match again, as it
 * is then. One that comes back after the match ended finds the party
 * gathering. A member the match doesn't count, one that came in while it
 * played, sees the party and "you play the next". The party is the
 * leader's game: once the leader goes, each member's ends, and its page
 * plays its own game again.
 */
import { Lobby } from "@arcadekit/net";
import {
  Action,
  App,
  Field,
  Me,
  Plugin,
  Singleton,
  State,
  System,
  Time,
  View,
} from "arcadekit";
import { Effect, Schema } from "effect";

import { Colors, Maps } from "./match.ts";
import { Address } from "./matchmaker.ts";
import { HEIGHT, Screen, WIDTH } from "./screen.ts";

/** The party: two friends, a map the leader sets, and a color each picks. */
export const Party = Lobby.plugin({
  players: 2,
  settings: Schema.Struct({ map: Maps }),
  pick: Schema.Struct({ color: Colors }),
  leader: true,
  name: "party/Lobby",
});

/** Whether the player asked to go online, and the code its party is open on. */
const Online = Singleton.define(
  "party/Online",
  { asked: Field.bool, code: Field.json<string>("") },
  { asked: false, code: "" }
);
/** The match the party plays, from the tick the leader said where it is. */
const Trip = Singleton.define(
  "party/Trip",
  {
    match: Field.json<Address | null>(null),
    at: Field.i32,
    last: Field.json<string>(""),
  },
  { match: null, at: 0, last: "" }
);

/** The player asks, from the menu, to open its game to friends. */
export const GoOnline = Action.define("party/GoOnline");
/** The game is open on the room the code names: what friends join by. */
export const Opened = Action.define("party/Opened", {
  payload: Schema.Struct({ code: Schema.String }),
});
/** The leader says where the match the matchmaker found plays. */
export const Found = Action.define("party/Found", { payload: Address });
/** The leader says the match is over, and how it went: the party gathers again. */
export const Back = Action.define("party/Back", {
  payload: Schema.Struct({ result: Schema.String }),
});

/** Whether `from` leads the party: the member in it longest. */
const leads = (from: string | undefined) =>
  Effect.map(
    Singleton.Read(Party.Held),
    ({ members }) => from !== undefined && members[0] === from
  );

const handlers = [
  Action.handler(GoOnline, function* (_, { from }) {
    if (yield* leads(from)) {
      (yield* Singleton.Write(Online)).asked = true;
    }
  }),
  Action.handler(Opened, function* ({ code }, { from }) {
    if (yield* leads(from)) {
      (yield* Singleton.Write(Online)).code = code;
    }
  }),
  Action.handler(Found, function* (match, { from }) {
    const playing = (yield* State.Reader(Lobby.Phase)).is("playing");
    if (playing && (yield* leads(from))) {
      const trip = yield* Singleton.Write(Trip);
      trip.match = match;
      trip.at = (yield* Time).tick;
    }
  }),
  Action.handler(Back, function* ({ result }, { from }) {
    if (yield* leads(from)) {
      const trip = yield* Singleton.Write(Trip);
      trip.match = null;
      trip.last = result;
      (yield* State.Setter(Lobby.Phase)).set("gathering");
    }
  }),
] as const;

/**
 * Where this player's game is, which the page shows and the player's
 * program follows: online or not, the lobby, and the match its party plays.
 */
export const Status = View.define("party/Status", {
  asked: false,
  code: "",
  phase: "gathering" as "gathering" | "playing",
  leader: "",
  began: 0,
  players: [] as readonly string[],
  colors: {} as Readonly<Record<string, typeof Colors.Type>>,
  map: "" as "" | typeof Maps.Type,
  match: null as Address | null,
  at: 0,
  last: "",
});

const ShowStatus = View.publish(Status, function* () {
  const online = yield* Singleton.Read(Online);
  const held = yield* Singleton.Read(Party.Held);
  const trip = yield* Singleton.Read(Trip);
  return {
    asked: online.asked,
    code: online.code,
    phase: (yield* State.Reader(Lobby.Phase)).value,
    leader: held.members[0] ?? "",
    began: held.began,
    players: held.players,
    colors: Object.fromEntries(
      Object.entries(held.picks).map(([who, { color }]) => [who, color])
    ),
    map: held.settings?.map ?? "",
    match: trip.match,
    at: trip.at,
    last: trip.last,
  };
});

// While its player plays the match, the match draws on the canvas, and the
// party draws nothing.
const Draw = System.frame("party/Draw", function* () {
  const screen = yield* Screen;
  const trip = yield* Singleton.Read(Trip);
  const me = yield* Me;
  if (
    screen === undefined ||
    (me !== undefined && trip.match?.players.includes(me) === true)
  ) {
    return;
  }
  const online = yield* Singleton.Read(Online);
  const { members } = yield* Singleton.Read(Party.Held);
  const { tick } = yield* Time;
  screen.fillStyle = "#181d29";
  screen.fillRect(0, 0, WIDTH, HEIGHT);
  // Something that moves, so that a game that runs shows it.
  screen.fillStyle = "#78dce8";
  screen.fillRect((tick * 4) % WIDTH, HEIGHT - 8, 24, 4);
  screen.fillStyle = "#c8d0e0";
  screen.font = "16px system-ui, sans-serif";
  screen.fillText(
    online.code === "" ? "Alone" : `Party ${online.code}`,
    16,
    32
  );
  screen.fillText(members.join(", "), 16, 64);
  if (trip.match !== null) {
    screen.fillText("The party plays a match: you play the next.", 16, 96);
  }
});

export const PartyGame = App.define({
  plugins: [
    View.plugin,
    Party,
    Plugin.make("party/Rules", {
      handlers,
      systems: [ShowStatus, Draw],
    }),
  ],
});
