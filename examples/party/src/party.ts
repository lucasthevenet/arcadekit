/**
 * The page's own game, which its player plays from the first frame, with
 * no room: a menu, and the party it gathers. It is a session from its first
 * tick, `Session.alone`, so going online is opening it: the game goes on as
 * it was, now open to friends on a room named by a code.
 *
 * Who is in the party, what each picked, the map and who is ready are the
 * lobby's, `Lobby.plugin`. Once every member is ready the lobby begins a
 * match, and the leader asks the matchmaker for one: the party looks for a
 * match until the matchmaker finds one, or its leader stops looking with
 * `StopLooking`. Then the leader asks the matchmaker to withdraw the ticket,
 * and the party gathers again once it did, `Stopped`, or plays the match
 * the matchmaker had already put it in, `Found`, and says so. Each plays the
 * match in another room, while the party's stays open, and the leader's
 * `Back` gathers the party again once the match is over.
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
 * A page that closes says no word as it goes: the others hear from the
 * relay that its socket closed, and wait for it to come back for a while,
 * their `awayFor`, before they let it go. A member
 * whose page closed during a match keeps its runner in the race for five
 * seconds, the referee's `awayFor`, in which the runner goes on by itself,
 * and then the referee lets it go and the runner stands; the race waits for
 * every runner for its first five seconds, and after that goes on without
 * those not in it. The leader lets it go from the party after ten seconds.
 * It comes back to the party by the code, under its name, and the party's
 * game it is handed as it comes in says where its match plays, so it joins
 * the match again, as it is then. One that comes back after the match ended
 * finds the party gathering. A member the match doesn't count, one that came
 * in while it played, sees the party and "you play the next".
 *
 * The party is the leader's game: once the leader goes, each member's ends.
 * A leader whose program stops shuts its game, which tells each member,
 * whose game ends with `Session.Dropped`. A leader whose page closed says
 * nothing, and each member's game ends ten seconds after the relay said its
 * socket closed, a member's `awayFor`, with `Session.AwayTooLong`. Either
 * way the member's page says "The party ended." and plays its own game
 * again. A leader whose link goes silent while its socket stays open is not
 * noticed: the relay says nothing of it, and the members wait until it
 * comes back.
 *
 * A relay that stops and starts again is the same to a party as every page
 * closing and coming back: one away for a few seconds loses nobody, and one
 * away for about ten, a member's `awayFor`, ends the party for its members,
 * while the leader keeps it alone, though each room would have tried to
 * connect again for longer.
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
import { MatchAddress } from "./matchmaker.ts";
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
/**
 * The match the party plays, from the tick the leader said where it is;
 * whether its leader stopped looking for one, and waits for the
 * matchmaker's word; and what the party says of its last match.
 */
const Trip = Singleton.define(
  "party/Trip",
  {
    match: Field.json<MatchAddress | null>(null),
    at: Field.i32,
    stopping: Field.bool,
    last: Field.json<string>(""),
  },
  { match: null, at: 0, stopping: false, last: "" }
);

/** The player asks, from the menu, to open its game to friends. */
export const GoOnline = Action.define("party/GoOnline");
/** The game is open on the room the code names: what friends join by. */
export const Opened = Action.define("party/Opened", {
  payload: Schema.Struct({ code: Schema.String }),
});
/**
 * The leader says where the match the matchmaker found plays, which the
 * party plays even if its leader stopped looking as the matchmaker found it.
 */
export const Found = Action.define("party/Found", { payload: MatchAddress });
/** The leader stops looking for a match, and asks the matchmaker to withdraw its ticket. */
export const StopLooking = Action.define("party/StopLooking");
/** The matchmaker withdrew the party's ticket: the party gathers again. */
export const Stopped = Action.define("party/Stopped");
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
      if (trip.stopping) {
        trip.stopping = false;
        trip.last = "A match was found as the party stopped looking.";
      }
    }
  }),
  Action.handler(StopLooking, function* (_, { from }) {
    const playing = (yield* State.Reader(Lobby.Phase)).is("playing");
    const { match } = yield* Singleton.Read(Trip);
    if (playing && match === null && (yield* leads(from))) {
      (yield* Singleton.Write(Trip)).stopping = true;
    }
  }),
  Action.handler(Stopped, function* (_, { from }) {
    const playing = (yield* State.Reader(Lobby.Phase)).is("playing");
    const { match, stopping } = yield* Singleton.Read(Trip);
    if (playing && match === null && stopping && (yield* leads(from))) {
      (yield* Singleton.Write(Trip)).stopping = false;
      (yield* State.Setter(Lobby.Phase)).set("gathering");
    }
  }),
  Action.handler(Back, function* ({ result }, { from }) {
    if (yield* leads(from)) {
      const trip = yield* Singleton.Write(Trip);
      trip.match = null;
      trip.stopping = false;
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
  match: null as MatchAddress | null,
  at: 0,
  stopping: false,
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
    stopping: trip.stopping,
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
