/**
 * A game with a lobby, for tests: players gather, pick a hero, and play
 * matches in which each scores, and a match draws a number as it begins.
 * A test's game lists `View.plugin`, `Party` and `Rules`.
 */
import {
  Action,
  Event,
  Field,
  Plugin,
  Random,
  Singleton,
  State,
  System,
  Time,
} from "arcadekit";
import { Schema } from "effect";

import { Lobby } from "../src/index.ts";

export const Settings = Schema.Struct({ map: Schema.String });
export const Hero = Schema.Struct({
  hero: Schema.Literals(["knight", "mage"]),
});

export const Party = Lobby.plugin({
  players: { min: 2, max: 3 },
  settings: Settings,
  pick: Hero,
});

/** What a match holds: each player's points, its map, the tick it began and what it drew then. */
export const Match = Singleton.define("party/Match", {
  points: Field.json<Readonly<Record<string, number>>>({}),
  map: Field.json<string>(""),
  began: Field.json<number>(0),
  drawn: Field.json<number>(0),
  /** What it drew on each tick it played, added up. */
  rolled: Field.json<number>(0),
  /** Who came into the game and went from it, as the lobby told it. */
  came: Field.json<readonly string[]>([]),
  went: Field.json<readonly string[]>([]),
});

/** The game hears who comes and goes from the lobby, which handles the session's word of it. */
const Hear = System.tick("party/Hear", function* () {
  const came = (yield* Event.Reader(Lobby.Joined)).read();
  const went = (yield* Event.Reader(Lobby.Left)).read();
  if (came.length + went.length === 0) {
    return;
  }
  const match = yield* Singleton.Write(Match);
  match.came = [...match.came, ...came.map(({ peer }) => peer)];
  match.went = [
    ...match.went,
    ...went.map(({ peer, vanished }) =>
      vanished ? `${peer}, vanished` : peer
    ),
  ];
});

/** A match begins: its players, as the lobby fixed them, and a draw. */
const Start = State.onEnter(
  Lobby.Phase,
  "playing",
  "party/Start",
  function* () {
    const { players, settings } = yield* Singleton.Read(Party.Held);
    const match = yield* Singleton.Write(Match);
    match.points = Object.fromEntries(players.map((name) => [name, 0]));
    match.map = settings?.map ?? "";
    match.began = (yield* Time).tick;
    match.drawn = (yield* Random).int(0, 1_000_000_000);
  }
);

/** Each tick of a match draws. */
const Roll = System.tick("party/Roll", function* () {
  const match = yield* Singleton.Write(Match);
  match.rolled = (match.rolled + (yield* Random).int(0, 1000)) % 1_000_000;
}).pipe(System.runIf(State.is(Lobby.Phase, "playing")));

export const Score = Action.define("party/Score", {
  payload: Schema.Struct({ points: Schema.Int }),
});
const score = Action.handler(Score, function* ({ points }, { from = "" }) {
  const match = yield* Singleton.Write(Match);
  const had = match.points[from];
  if (had !== undefined) {
    match.points = { ...match.points, [from]: had + points };
  }
});

/** The match is over: back to the lobby. */
export const End = Action.define("party/End");
const end = Action.handler(End, function* () {
  (yield* State.Setter(Lobby.Phase)).set("gathering");
});

export const Rules = Plugin.make("party/Rules", {
  systems: [Hear, Start, Roll],
  handlers: [score, end],
});
