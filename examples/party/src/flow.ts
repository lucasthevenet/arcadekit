/**
 * What the check shows of parties and matches, step by step, against a
 * relay, with no page: each player's program plays alone first; one opens
 * a party, a friend joins it by its code and sees the lobby, and one more is
 * refused; two parties are matched into one match, which a referee under
 * Node orders while each player is in two rooms; the match ends on one hash
 * for all; each is back in its party; and a second match plays from other
 * settings, with a player that drops as it begins and comes back.
 *
 * `check.ts` runs it against a relay a person started, and `party.test.ts`
 * against one of its own. It dies on the first step that fails, and says
 * which. The page's walk under Playwright reuses its steps.
 */
import { Room } from "@arcadekit/net";
import type { View } from "arcadekit";
import { Effect, Exit, Option, Scope, Stream } from "effect";

import { matchmaker } from "./matchmaker.ts";
import type { Ended, Where } from "./matchmaker.ts";
import { GoOnline, Party, Status } from "./party.ts";
import { alone, joined } from "./player.ts";
import type { Played, Options as PlayerOptions } from "./player.ts";

/** The relay the flow runs against, and what it says as it goes. */
export interface Options extends Where {
  /** Says a step that held. */
  readonly say: (line: string) => Effect.Effect<void>;
}

/** Dies, saying what did not hold, unless `ok`. */
export const holds = (ok: boolean, what: string) =>
  ok
    ? Effect.void
    : Effect.die(new Error(`the party did not do this: ${what}`));

/** Waits for `ok`, for 15 seconds at most, and dies saying `what` did not come. */
export const waitFor = (ok: () => boolean, what: string) =>
  Effect.gen(function* () {
    for (let i = 0; i < 300 && !ok(); i++) {
      yield* Effect.sleep(50);
    }
    yield* holds(ok(), what);
  });

/** What the flow reads of a player's game: its views. */
interface Seeing {
  readonly changes: <A>(view: View.View<A>) => Stream.Stream<A>;
}

/** The first value of `view` that `ok` takes, within 15 seconds. */
export const seen = <A>(
  ui: Seeing,
  view: View.View<A>,
  ok: (value: A) => boolean,
  what: string
) =>
  ui.changes(view).pipe(
    Stream.filter(ok),
    Stream.runHead,
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.die(new Error(`the party did not do this: ${what}`)),
        onSome: Effect.succeed,
      })
    ),
    Effect.timeoutOrElse({
      duration: "15 seconds",
      orElse: () => Effect.die(new Error(`the party did not do this: ${what}`)),
    })
  );

/** A player's program, in a scope of its own that `gone` closes. */
export const begin = <A, U, E>(
  name: string,
  program: Effect.Effect<{ readonly app: A; readonly ui: U }, E, Scope.Scope>
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const run = yield* Scope.provide(program, scope).pipe(
      Effect.onError(() => Scope.close(scope, Exit.void))
    );
    return {
      name,
      app: run.app,
      // The party's game lists View.plugin, so each run has a bridge.
      ui: run.ui as NonNullable<U>,
      gone: Scope.close(scope, Exit.void),
    };
  });

/**
 * Who is in a room, as the relay says, to a peer that joins it to look: the
 * first members `ok` takes, or those in it after 5 seconds.
 */
export const inRoom = (
  relay: string,
  room: string,
  ok: (members: readonly string[]) => boolean
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const looking = yield* Room.join({ relay, room, me: "observer" });
      const others = (members: readonly string[]) =>
        members.filter((member) => member !== "observer");
      const members = yield* looking.changes.pipe(
        Stream.map(others),
        Stream.filter(ok),
        Stream.runHead,
        Effect.orDie,
        Effect.timeoutOrElse({
          duration: "5 seconds",
          orElse: () => Effect.succeedNone,
        })
      );
      return Option.getOrElse(members, () => others(looking.members));
    })
  );

/**
 * Holds that each of `parties` plays the match, `room`, and is in its
 * party's room still: from the rooms, as the relay says. It looks until the
 * match's room has every player, and holds the match is not over then.
 */
export const inTwoRooms = (
  relay: string,
  parties: readonly {
    readonly room: string;
    readonly members: readonly string[];
  }[],
  match: string,
  over: () => boolean
) =>
  Effect.gen(function* () {
    const players = parties.flatMap(({ members }) => members);
    const all = (members: readonly string[]) =>
      players.every((one) => members.includes(one));
    const playing = yield* inRoom(relay, match, all);
    yield* holds(
      all(playing) && !over(),
      `have each player in the match's room as it plays: ${playing.join(", ")}`
    );
    const rooms: string[] = [];
    for (const { room, members } of parties) {
      const has = (now: readonly string[]) =>
        members.every((one) => now.includes(one));
      const party = yield* inRoom(relay, room, has);
      yield* holds(
        has(party) && !over(),
        `keep each player in its party's room while it plays: ${party.join(", ")} in ${room}`
      );
      rooms.push(`${party.join(" and ")} in ${room}`);
    }
    return `${rooms.join(", ")}, and ${playing.join(", ")} in ${match}`;
  });

/** Holds that every player ended the match on the referee's tick and hash. */
export const onOneHash = (end: Ended, played: readonly Played[]) =>
  holds(
    played.length > 0 &&
      played.every(
        ({ room, tick, hash }) =>
          room === end.room && tick === end.tick && hash === end.hash
      ),
    `end the match on one hash for all: the referee on tick ${end.tick} and hash ${end.hash}, ${played.map(({ me, tick, hash }) => `${me} on tick ${tick} and hash ${hash}`).join(", ")}`
  );

export const flow = Effect.fnUntraced(function* ({
  relay,
  queue,
  say,
}: Options) {
  const ended: Ended[] = [];
  const played: Played[] = [];
  yield* Effect.forkScoped(
    matchmaker({ relay, queue }, (end) => Effect.sync(() => ended.push(end)))
  );
  const as = (me: string): PlayerOptions => ({
    relay,
    queue,
    me,
    told: (one) => Effect.sync(() => played.push(one)),
  });

  // --- each plays alone first --------------------------------------------------
  const ada = yield* begin("ada", alone(as("ada")));
  const graceAlone = yield* begin("grace", alone(as("grace")));
  yield* waitFor(
    () => ada.app.app.time.tick > 5 && graceAlone.app.app.time.tick > 5,
    "play each game alone from its first frame"
  );
  yield* holds(
    ada.app.room === undefined && graceAlone.app.room === undefined,
    "play alone, in no room"
  );
  yield* say(
    `✓ ada and grace each play their own game alone from the first frame, in no room: ada on tick ${ada.app.app.time.tick}, grace on tick ${graceAlone.app.app.time.tick}`
  );

  // --- ada opens a party, and grace joins it by its code ----------------------
  const before = ada.app.app.time.tick;
  yield* Effect.orDie(ada.ui.send(GoOnline));
  const { code } = yield* seen(
    ada.ui,
    Status,
    ({ code }) => code !== "",
    "open the game on a room once its player asks"
  );
  yield* holds(
    ada.app.room !== undefined && ada.app.app.time.tick > before,
    "open the game it plays, without beginning another"
  );
  yield* say(
    `✓ ada opened the game she plays to friends, on tick ${ada.app.app.time.tick}: its code is ${code}`
  );
  yield* graceAlone.gone;
  const grace = yield* begin("grace", joined(as("grace"), code));
  const lobby = yield* seen(
    grace.ui,
    Party.View,
    ({ members }) => members.join() === "ada,grace",
    "let grace in by the code, and show her the lobby"
  );
  yield* say(
    `✓ grace left her own game, joined ada's by the code, and sees the lobby: ${lobby.members.join(" and ")} in, ${lobby.leader} leads, ${lobby.phase}`
  );
  const late = yield* Effect.exit(
    begin("barbara", joined(as("barbara"), code))
  );
  const refused = Exit.isFailure(late)
    ? Option.getOrUndefined(Exit.findErrorOption(late))
    : undefined;
  yield* holds(
    refused !== undefined &&
      refused._tag === "SessionJoinRefused" &&
      JSON.stringify(refused.refusal).includes("too many"),
    `refuse a third friend, past the party's size: ${JSON.stringify(refused)}`
  );
  yield* say(
    `✓ barbara, a third, was refused by the party of two: ${refused?._tag === "SessionJoinRefused" ? JSON.stringify(refused.refusal) : ""}`
  );

  // --- a second party ------------------------------------------------------------
  const edsger = yield* begin("edsger", alone(as("edsger")));
  yield* Effect.orDie(edsger.ui.send(GoOnline));
  const other = yield* seen(
    edsger.ui,
    Status,
    ({ code }) => code !== "",
    "open edsger's game"
  );
  const linus = yield* begin("linus", joined(as("linus"), other.code));
  yield* seen(
    edsger.ui,
    Party.View,
    ({ members }) => members.join() === "edsger,linus",
    "let linus into edsger's party"
  );
  yield* say(
    `✓ edsger opened a second party, ${other.code}, and linus joined it`
  );

  const parties = [
    { leader: ada, members: [ada, grace], room: `party-${code}` },
    { leader: edsger, members: [edsger, linus], room: `party-${other.code}` },
  ];

  /**
   * Plays a match on `map`, with these colors, and holds all of it. With
   * `drops`, grace's program stops as the match begins, and she comes back.
   */
  const match = (
    map: "dunes" | "isles",
    colors: Readonly<Record<string, "red" | "green" | "blue">>,
    drops = false
  ) =>
    Effect.gen(function* () {
      const count = ended.length;
      for (const { leader, members } of parties) {
        yield* Effect.orDie(leader.ui.send(Party.Set, { map }));
        for (const member of members) {
          yield* Effect.orDie(
            member.ui.send(Party.Pick, { color: colors[member.name]! })
          );
        }
        for (const member of members) {
          yield* Effect.orDie(member.ui.send(Party.Ready));
        }
      }
      // Each party's game says where its match plays, on one tick for all.
      const where = yield* Effect.forEach(parties, ({ members }) =>
        Effect.forEach(members, (member) =>
          seen(
            member.ui,
            Status,
            ({ match }) => match !== null,
            `tell ${member.name} where the match plays`
          )
        )
      );
      const rooms = new Set(where.flat().map(({ match }) => match!.room));
      const ticks = where.map((party) => new Set(party.map(({ at }) => at)));
      yield* holds(
        rooms.size === 1 && ticks.every((at) => at.size === 1),
        `put both parties in one match, and tell each member on the same tick: ${[...rooms].join()}`
      );
      const [room] = rooms;
      yield* say(
        `✓ both parties were ready for the ${map}, and the matchmaker put them in one match, ${room}: each member read where on its party's tick ${ticks.map((at) => [...at][0]).join(" and ")}`
      );
      if (drops) {
        // Her page closed, say. The race waits for her runner, for five
        // seconds at most, and her party's game still says where it plays.
        const [{ members }] = parties as [(typeof parties)[number]];
        yield* members[1]!.gone;
        const back = yield* begin("grace", joined(as("grace"), code));
        members[1] = back;
        const told = yield* seen(
          back.ui,
          Status,
          ({ match: now }) => now?.room === room,
          "tell grace where the match she plays is, once she is back"
        );
        yield* say(
          `✓ grace's program stopped as the match began, and she came back to her party by its code: its game told her the match she plays, ${told.match?.room}, as she came in`
        );
      }
      const both = yield* inTwoRooms(
        relay,
        parties.map(({ room, members }) => ({
          room,
          members: members.map(({ name }) => name),
        })),
        room!,
        () => ended.length > count
      );
      yield* say(
        `✓ while the match plays, each player is in two rooms: ${both}`
      );

      yield* waitFor(
        () => ended.length > count && played.length >= 4 * ended.length,
        "end the match, and tell each player how it ended"
      );
      const end = ended[count]!;
      const mine = played.filter((one) => one.room === end.room);
      yield* onOneHash(end, mine);
      yield* holds(end.map === map, `play the map its parties set: ${end.map}`);
      yield* say(
        `✓ the referee ended the match on tick ${end.tick}, the ${end.winner} team won on the ${end.map}, and ${mine.map(({ me }) => me).join(", ")} and the referee are all on hash ${end.hash}`
      );

      // Each is back in its party, which gathers again.
      for (const { leader, members } of parties) {
        for (const member of members) {
          yield* seen(
            member.ui,
            Status,
            ({ phase, match }) => phase === "gathering" && match === null,
            `bring ${member.name} back to its party once the match is over`
          );
        }
        const view = yield* seen(
          leader.ui,
          Party.View,
          ({ members: now }) => now.length === members.length,
          "keep every member in the party"
        );
        yield* say(
          `✓ ${view.members.join(" and ")} are back in their party, which gathers again: "${(yield* seen(leader.ui, Status, () => true, "show the party")).last}"`
        );
      }
    });

  yield* match("dunes", {
    ada: "red",
    grace: "green",
    edsger: "blue",
    linus: "red",
  });
  yield* match(
    "isles",
    { ada: "blue", grace: "red", edsger: "green", linus: "green" },
    true
  );

  // The members first, then the leaders, whose games they are in.
  for (const { members } of parties.toReversed()) {
    for (const member of members.toReversed()) {
      yield* member.gone;
    }
  }
});
