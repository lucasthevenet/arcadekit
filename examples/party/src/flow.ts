/**
 * What the check shows of parties and matches, step by step, against a
 * relay, with no page: each player's program plays alone first; one opens
 * a party, a friend joins it by its code and sees the lobby, and one more is
 * refused; the party, alone in the queue, looks for a match until its
 * leader stops looking; two parties are matched into one match, which a
 * referee under Node orders while each player is in two rooms; the match
 * ends on one hash for all; each is back in its party; a second match plays
 * from other settings, other colors and another seed, with a player that
 * drops as it begins and comes back; and a match nobody came to ends, and
 * its referee lets its room go.
 *
 * `check.ts` runs it against a relay a person started, and `party.test.ts`
 * against one of its own. It dies on the first step that fails, and says
 * which. The page's walk under Playwright reuses its steps.
 */
import { Room } from "@arcadekit/net";
import type { View } from "arcadekit";
import { Effect, Exit, Fiber, Option, Queue, Scope, Stream } from "effect";

import { find, matchmaker } from "./matchmaker.ts";
import type { Ended, Matchmaking } from "./matchmaker.ts";
import { GoOnline, Party, Status, StopLooking } from "./party.ts";
import { alone, joined } from "./player.ts";
import type { Played, Options as PlayerOptions } from "./player.ts";

/** The relay the flow runs against, and what it says as it goes. */
export interface Options extends Matchmaking {
  /** Says a step that held. */
  readonly say: (line: string) => Effect.Effect<void>;
}

/** The death of a step that did not hold: it says what. */
const failed = (what: string) =>
  Effect.die(new Error(`the party did not do this: ${what}`));

/** Dies, saying what did not hold, unless `ok`. */
export const holds = (ok: boolean, what: string) =>
  ok ? Effect.void : failed(what);

/** `effect`, or a death that says `what` did not come within 15 seconds. */
export const within =
  (what: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.timeoutOrElse({
        duration: "15 seconds",
        orElse: () => failed(what),
      })
    );

/** The first value of `view` that `ok` takes, within 15 seconds. */
export const seen = <A>(
  ui: Pick<View.Bridge, "changes">,
  view: View.View<A>,
  ok: (value: A) => boolean,
  what: string
) =>
  ui
    .changes(view)
    .pipe(
      Stream.filter(ok),
      Stream.runHead,
      Effect.flatMap(
        Option.match({ onNone: () => failed(what), onSome: Effect.succeed })
      ),
      within(what)
    );

/** A player's program, in a scope of its own that `gone` closes. */
export const begin = <N extends string, A, U, E>(
  name: N,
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
      ui: run.ui,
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
 * match's room has every player, and holds the match is not `over` then.
 */
export const inTwoRooms = (
  relay: string,
  parties: readonly {
    readonly room: string;
    readonly members: readonly string[];
  }[],
  match: string,
  over: Effect.Effect<boolean>
) =>
  Effect.gen(function* () {
    const players = parties.flatMap(({ members }) => members);
    const all = (members: readonly string[]) =>
      players.every((one) => members.includes(one));
    const playing = yield* inRoom(relay, match, all);
    yield* holds(
      all(playing) && !(yield* over),
      `have each player in the match's room as it plays: ${playing.join(", ")}`
    );
    const rooms: string[] = [];
    for (const { room, members } of parties) {
      const has = (now: readonly string[]) =>
        members.every((one) => now.includes(one));
      const party = yield* inRoom(relay, room, has);
      yield* holds(
        has(party) && !(yield* over),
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
    `end the match on one hash for all: the referee on tick ${end.tick} and hash ${end.hash}, ${played.map(({ me, room, tick, hash }) => `${me} in ${room} on tick ${tick} and hash ${hash}`).join(", ")}`
  );

/** Whether each player's world gave each runner the color its player picked. */
export const inTheirColors = (
  played: readonly Played[],
  colors: Readonly<Record<string, string>>
) =>
  played.every(
    (one) =>
      Object.keys(one.colors).length === Object.keys(colors).length &&
      Object.entries(colors).every(([who, color]) => one.colors[who] === color)
  );

type Color = "red" | "green" | "blue";

export const flow = Effect.fnUntraced(function* ({
  relay,
  queue,
  say,
}: Options) {
  // Each match the referees end, and how each ended for each player, in
  // the order they come.
  const ended = yield* Queue.unbounded<Ended>();
  const played = yield* Queue.unbounded<Played>();
  yield* Effect.forkScoped(
    matchmaker({ relay, queue }, (end) =>
      Effect.asVoid(Queue.offer(ended, end))
    )
  );
  const as = (me: string): PlayerOptions => ({
    relay,
    queue,
    me,
    told: (one) => Effect.asVoid(Queue.offer(played, one)),
  });

  // A match nobody comes to, made first, in a queue of its own: the flow
  // looks at how it ended last.
  const empty = { relay, queue: `${queue}-empty` };
  const deserted = yield* Queue.unbounded<Ended>();
  yield* Effect.forkScoped(
    matchmaker(empty, (end) => Effect.asVoid(Queue.offer(deserted, end)))
  );
  const ghost = (party: string, who: string) =>
    find(empty, {
      party,
      players: [who],
      colors: { [who]: "red" },
      map: "dunes",
    });
  const ghosts = yield* Effect.forkScoped(
    Effect.all([ghost("ghosts-1", "casper"), ghost("ghosts-2", "boo")], {
      concurrency: "unbounded",
    })
  );

  // --- each plays alone first --------------------------------------------------
  const ada = yield* begin("ada", alone(as("ada")));
  const graceAlone = yield* begin("grace", alone(as("grace")));
  // A run's tick is a number to read, and no stream says when it moves: the
  // flow reads it again until both games have played a few ticks.
  const ticking = () =>
    ada.app.app.time.tick > 5 && graceAlone.app.app.time.tick > 5;
  for (let looked = 0; looked < 300 && !ticking(); looked++) {
    yield* Effect.sleep(50);
  }
  yield* holds(ticking(), "play each game alone from its first frame");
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
  let grace = yield* begin("grace", joined(as("grace"), code));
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

  // --- alone in the queue, the party looks until its leader stops --------------
  yield* Effect.orDie(ada.ui.send(Party.Set, { map: "dunes" }));
  yield* Effect.orDie(ada.ui.send(Party.Pick, { color: "red" }));
  yield* Effect.orDie(grace.ui.send(Party.Pick, { color: "green" }));
  yield* Effect.orDie(ada.ui.send(Party.Ready));
  yield* Effect.orDie(grace.ui.send(Party.Ready));
  yield* seen(
    grace.ui,
    Status,
    ({ phase, match }) => phase === "playing" && match === null,
    "look for a match once every member is ready"
  );
  const asking = yield* inRoom(relay, queue, (members) => members.length > 1);
  yield* Effect.orDie(ada.ui.send(StopLooking));
  yield* seen(
    grace.ui,
    Status,
    ({ phase }) => phase === "gathering",
    "gather the party again once its leader stops looking"
  );
  const left = yield* inRoom(
    relay,
    queue,
    (members) => members.join() === "matchmaker"
  );
  yield* holds(
    asking.length === 2 && left.join() === "matchmaker",
    `ask in the queue while the party looks, and leave it once it stops: ${asking.join(", ")}, then ${left.join(", ")}`
  );
  yield* say(
    `✓ ready, the party looked for a match, alone in the queue with the matchmaker as ${asking.filter((one) => one !== "matchmaker").join()}, until ada stopped looking: it gathers again, and its ticket left the queue`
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

  const adas = { leader: ada, members: [ada, grace], room: `party-${code}` };
  const parties = [
    adas,
    { leader: edsger, members: [edsger, linus], room: `party-${other.code}` },
  ];

  /**
   * Plays a match on `map`, with these colors, and holds all of it. With
   * `drops`, grace's program stops as the match begins, and she comes back.
   */
  const match = (
    map: "dunes" | "isles",
    colors: Readonly<Record<"ada" | "grace" | "edsger" | "linus", Color>>,
    drops = false
  ) =>
    Effect.gen(function* () {
      for (const { leader, members } of parties) {
        yield* Effect.orDie(leader.ui.send(Party.Set, { map }));
        for (const member of members) {
          yield* Effect.orDie(
            member.ui.send(Party.Pick, { color: colors[member.name] })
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
      const rooms = new Set(where.flat().map(({ match }) => match?.room));
      const ticks = where.map((party) => new Set(party.map(({ at }) => at)));
      const [room] = rooms;
      if (room === undefined || rooms.size !== 1) {
        return yield* failed(
          `put both parties in one match: ${[...rooms].join()}`
        );
      }
      yield* holds(
        ticks.every((at) => at.size === 1),
        `tell each member where the match plays on the same tick: ${ticks.map((at) => [...at].join()).join(" and ")}`
      );
      yield* say(
        `✓ both parties were ready for the ${map}, and the matchmaker put them in one match, ${room}: each member read where on its party's tick ${ticks.map((at) => [...at].join()).join(" and ")}`
      );
      if (drops) {
        // Her page closed, say. The race waits for her runner, for five
        // seconds at most, and her party's game still says where it plays.
        yield* grace.gone;
        // Stands in for a defect of the kit: a room joined again at once
        // under its name is refused, "name taken", since the relay lets the
        // name go only once it hears the old socket close, and a first
        // connect does not try again. She comes back once the relay let her
        // go from both rooms.
        for (const one of [adas.room, room]) {
          const there = yield* inRoom(
            relay,
            one,
            (members) => !members.includes("grace")
          );
          yield* holds(
            !there.includes("grace"),
            `let grace go from ${one} once her program stopped: ${there.join(", ")}`
          );
        }
        grace = yield* begin("grace", joined(as("grace"), code));
        adas.members = [ada, grace];
        const told = yield* seen(
          grace.ui,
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
        parties.map(({ room: partyRoom, members }) => ({
          room: partyRoom,
          members: members.map(({ name }) => name),
        })),
        room,
        Effect.map(Queue.size(ended), (size) => size > 0)
      );
      yield* say(
        `✓ while the match plays, each player is in two rooms: ${both}`
      );

      const end = yield* within("end the match")(Queue.take(ended));
      const mine = yield* within("tell each player how the match ended")(
        Queue.takeN(played, 4)
      );
      yield* onOneHash(end, mine);
      yield* holds(
        end.map === map && inTheirColors(mine, colors),
        `play the map and the colors its parties set: the ${end.map}, ${mine.map((one) => JSON.stringify(one.colors)).join(", ")}`
      );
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
        const { last } = yield* seen(
          leader.ui,
          Status,
          () => true,
          "show the party"
        );
        yield* say(
          `✓ ${view.members.join(" and ")} are back in their party, which gathers again: "${last}"`
        );
      }
      return { end, mine };
    });

  const first = yield* match("dunes", {
    ada: "red",
    grace: "green",
    edsger: "blue",
    linus: "red",
  });
  const second = yield* match(
    "isles",
    { ada: "blue", grace: "red", edsger: "green", linus: "green" },
    true
  );
  // Each runner of the second match in another color than in the first, in
  // every player's world.
  const recolored = second.mine.every((now) =>
    first.mine.every((before) =>
      Object.entries(now.colors).every(
        ([who, color]) => before.colors[who] !== color
      )
    )
  );
  yield* holds(
    second.end.seed !== first.end.seed && recolored,
    `play the second match from another seed, in other colors: seeds ${first.end.seed} and ${second.end.seed}, ${first.mine.map(({ colors }) => JSON.stringify(colors)).join()} and ${second.mine.map(({ colors }) => JSON.stringify(colors)).join()}`
  );
  yield* say(
    `✓ the second match was another: from seed ${second.end.seed}, the first's ${first.end.seed}, and each runner in another color, the one its player picked for it`
  );

  // --- a match nobody came to -----------------------------------------------------
  const [nobodys] = yield* Fiber.join(ghosts);
  const deserts = yield* within("end a match nobody came to")(
    Queue.take(deserted)
  );
  const stays = yield* inRoom(
    relay,
    nobodys.room,
    (members) => members.length === 0
  );
  yield* holds(
    deserts.winner === "" && stays.length === 0,
    `end a match nobody came to, won by nobody, and let its room go: won by "${deserts.winner}", ${stays.join(", ")} in ${nobodys.room}`
  );
  yield* say(
    `✓ a match nobody came to, ${nobodys.room}, ended on tick ${deserts.tick} with no winner once its race had waited for its runners, and its referee let its room go`
  );

  // The members first, then the leaders, whose games they are in.
  for (const one of [linus, edsger, grace, ada]) {
    yield* one.gone;
  }
});
