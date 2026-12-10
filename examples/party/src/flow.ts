/**
 * What the check shows of parties and matches, step by step, against a
 * relay, with no page: each player's program plays alone first; one opens
 * a party, a friend joins it by its code and sees the lobby, and one more is
 * refused; a second party opens; a party's leader stops looking just as the
 * other party asks, and the flow steps the matchmaker by hand to hear the
 * two in each order: the withdraw first, and neither party plays, then the
 * ask first, and both do; two parties are matched into one match, which a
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

import { find, matchmaker, stub } from "./matchmaker.ts";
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
  // The matchmaker, which the flow steps by hand until both parties have
  // stopped looking as the other asked, and which runs by itself after.
  const queued = yield* stub({ relay, queue }, (end) =>
    Effect.asVoid(Queue.offer(ended, end))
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
    find(
      empty,
      { party, players: [who], colors: { [who]: "red" }, map: "dunes" },
      Effect.never
    );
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
  const edsgers = {
    leader: edsger,
    members: [edsger, linus],
    room: `party-${other.code}`,
  };
  const parties = [adas, edsgers];
  type Colors = Readonly<Record<"ada" | "grace" | "edsger" | "linus", Color>>;

  /** Sets a party's map, and each member's color, and readies each member. */
  const readies = (
    { leader, members }: (typeof parties)[number],
    map: "dunes" | "isles",
    colors: Colors
  ) =>
    Effect.gen(function* () {
      yield* leader.ui.send(Party.Set, { map });
      for (const member of members) {
        yield* member.ui.send(Party.Pick, { color: colors[member.name] });
      }
      for (const member of members) {
        yield* member.ui.send(Party.Ready);
      }
    }).pipe(Effect.orDie);

  /**
   * The name a party looks for a match under in the queue, once its leader's
   * game says it looks: its code and the tick its lobby began the match on.
   */
  const looks = ({ leader }: (typeof parties)[number]) =>
    Effect.map(
      seen(
        leader.ui,
        Status,
        ({ phase, match, stopping }) =>
          phase === "playing" && match === null && !stopping,
        `have ${leader.name}'s party look for a match once every member is ready`
      ),
      (now) => `${now.code}-${now.began}`
    );

  /** Waits until the matchmaker heard `party` say `said`, and holds it for a step. */
  const heard = (party: string, said: "Ask" | "Withdraw") =>
    within(`have the matchmaker hear ${party} ${said}`)(
      queued.heard(party, said)
    );

  // --- a party stops looking as another asks: the withdraw heard first ---------
  const dunes: Colors = {
    ada: "red",
    grace: "green",
    edsger: "blue",
    linus: "red",
  };
  yield* readies(adas, "dunes", dunes);
  const adaWent = yield* looks(adas);
  yield* heard(adaWent, "Ask");
  yield* queued.step(adaWent);
  yield* readies(edsgers, "dunes", dunes);
  const edsgerWent = yield* looks(edsgers);
  yield* Effect.orDie(ada.ui.send(StopLooking));
  yield* heard(edsgerWent, "Ask");
  yield* heard(adaWent, "Withdraw");
  // Ada's withdraw, then edsger's ask.
  yield* queued.step(adaWent);
  yield* queued.step(edsgerWent);
  yield* seen(
    grace.ui,
    Status,
    ({ phase, match }) => phase === "gathering" && match === null,
    "gather ada's party again, with no match, once the matchmaker withdrew its ticket"
  );
  yield* seen(
    linus.ui,
    Status,
    ({ phase, match }) => phase === "playing" && match === null,
    "have edsger's party look on, alone in the queue"
  );
  yield* Effect.orDie(edsger.ui.send(StopLooking));
  yield* heard(edsgerWent, "Withdraw");
  yield* queued.step(edsgerWent);
  yield* seen(
    linus.ui,
    Status,
    ({ phase, match }) => phase === "gathering" && match === null,
    "gather edsger's party again, with no match, once the matchmaker withdrew its ticket"
  );
  const left = yield* inRoom(
    relay,
    queue,
    (members) => members.join() === "matchmaker"
  );
  yield* holds(
    left.join() === "matchmaker",
    `leave the queue once the matchmaker withdrew each party's ticket: ${left.join(", ")}`
  );
  yield* say(
    `✓ ada stopped looking as edsger's party asked, and the matchmaker heard her withdraw first: it withdrew her ticket, and edsger's party looked on alone in the queue until edsger stopped too; neither played, each party gathers again, and both tickets left the queue`
  );

  // --- a party stops looking as another asks: the ask heard first --------------
  yield* readies(adas, "dunes", dunes);
  const adaWentAgain = yield* looks(adas);
  yield* heard(adaWentAgain, "Ask");
  yield* queued.step(adaWentAgain);
  yield* readies(edsgers, "dunes", dunes);
  const edsgerWentAgain = yield* looks(edsgers);
  yield* Effect.orDie(ada.ui.send(StopLooking));
  yield* heard(edsgerWentAgain, "Ask");
  yield* heard(adaWentAgain, "Withdraw");
  // Edsger's ask, then ada's withdraw.
  yield* queued.step(edsgerWentAgain);
  yield* queued.step(adaWentAgain);
  // From here the matchmaker steps itself.
  yield* Effect.forkScoped(queued.run);
  const told = yield* seen(
    ada.ui,
    Status,
    ({ match, last }) =>
      match !== null && /found as the party stopped looking/.test(last),
    "have ada's party play the match it was put in as it stopped looking, and say so"
  );
  yield* holds(
    told.match?.room === `${queue}-match-1`,
    `make no match of a ticket withdrawn: the first match made is ${told.match?.room}`
  );
  yield* say(
    `✓ ada stopped looking as edsger's party asked again, and the matchmaker heard edsger's party first: it put both in its first match, ${told.match?.room}, and answered ada's withdraw with it, so her party plays it too: "${told.last}"`
  );

  /**
   * Plays the match both parties are ready for, on `map`, with these
   * colors, and holds all of it. With `drops`, grace's program stops as the
   * match begins, and she comes back.
   */
  const plays = (map: "dunes" | "isles", colors: Colors, drops = false) =>
    Effect.gen(function* () {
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

  const first = yield* plays("dunes", dunes);
  const isles: Colors = {
    ada: "blue",
    grace: "red",
    edsger: "green",
    linus: "green",
  };
  for (const party of parties) {
    yield* readies(party, "isles", isles);
  }
  const second = yield* plays("isles", isles, true);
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
  const [found] = yield* Fiber.join(ghosts);
  if (Option.isNone(found)) {
    return yield* failed("put the ghosts in a match");
  }
  const nobodys = found.value;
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
