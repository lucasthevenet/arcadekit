/**
 * A stub matchmaker, and the referee that orders each match it makes.
 *
 * A party's leader hands `find` its ticket, and `find` hands back the
 * address of a match's room. Behind it, the matchmaker is a peer under Node
 * in a room of the relay, its queue: it puts two parties that want the same
 * map in one match, and starts a referee for it, a host with no player
 * (`plays: false`) in a room of the match's own, which orders it, admits
 * its players alone, and ends it once the race is over: won, or with no
 * runner left in it.
 *
 * A party that stops looking asks the matchmaker to withdraw its ticket,
 * and waits for the answer: that the ticket is withdrawn, or the match the
 * matchmaker had already put the party in, which the party then plays. The
 * matchmaker answers each party in the order it heard them, so no party
 * plays a match the other was told nothing of. A party whose leader goes
 * leaves the queue's room, and the matchmaker drops its ticket if it still
 * waits; one whose leader goes after it was matched leaves the other party
 * to race without it, as a player whose page closes does.
 *
 * The matchmaker is a stub a test can step: `stub` hands a `heard` that
 * waits for a party's words to arrive, and a `step` that answers what one
 * party said, so a test orders two parties' words as it likes;
 * `matchmaker` steps it, for every party, ten times a second.
 *
 * The referee runs where the matchmaker does, under Node, and never in a
 * page: a page that hosted the match would end it for everyone as it
 * closed, and its player could order it as it liked. The players join it
 * with `ahead: 0`, so each runs only the referee's turns.
 *
 * A real matchmaker is a service of its own: it rates each player's skill
 * and finds parties near it, in the player's region, widening the search
 * the longer one waits; it asks a fleet of game servers for one to host the
 * match, instead of running the referee itself; and it hands each player a
 * ticket the server checks in `admit`, instead of a list of names.
 */
import { Room, Session } from "@arcadekit/net";
import { Resource, Seed, Singleton, World } from "arcadekit";
import { Effect, Option, Schema } from "effect";

import { Colors, Course, Maps, Match, Rules } from "./match.ts";

/** The ticks a second of every match. */
export const HZ = 20;
/** The matchmaker's name in its room. */
const MATCHMAKER = "matchmaker";
/** The referee's name in a match's room. */
const REFEREE = "referee";
/** The channel tickets and answers go on. */
const TICKETS = "tickets";
/**
 * How long, in milliseconds, the referee waits for a player from when the
 * relay says its socket closed, before it lets it go, and its runner stands.
 * A page that closes says no word as it goes, and its runner goes on by
 * itself until then: five
 * seconds keeps it from running much of the race alone, and is longer than
 * a network takes to come back from a short drop.
 */
const AWAY_FOR = 5000;

/** Where the matchmaker hears tickets: the relay, and its room there. */
export interface Matchmaking {
  readonly relay: string;
  readonly queue: string;
  /**
   * How long a room of the relay keeps trying to connect again once its
   * socket dropped, in milliseconds, before it closes for good: the kit's
   * thirty seconds when none is given.
   */
  readonly reconnectFor?: number | undefined;
}

/**
 * Joins `room` of the relay `where` names, as `me`, trying to connect again
 * for as long as `where` says.
 */
export const joinRoom = (where: Matchmaking, room: string, me: string) =>
  Room.join({
    relay: where.relay,
    room,
    me,
    ...(where.reconnectFor === undefined
      ? {}
      : { reconnectFor: where.reconnectFor }),
  });

/**
 * What a party hands the matchmaker: a name of its own for this match, who
 * plays, in which colors, and on which map.
 */
export const Ticket = Schema.Struct({
  /**
   * The party's name in the queue's room: its code and the tick its lobby
   * began this match on, `<code>-<tick>`.
   */
  party: Schema.String,
  players: Schema.Array(Schema.String),
  colors: Schema.Record(Schema.String, Colors),
  map: Maps,
});
export type Ticket = typeof Ticket.Type;

/** Where a match plays: its room, its referee and channel there, its map, and who plays it. */
export const MatchAddress = Schema.Struct({
  room: Schema.String,
  host: Schema.String,
  channel: Schema.String,
  map: Maps,
  players: Schema.Array(Schema.String),
});
export type MatchAddress = typeof MatchAddress.Type;

/** What a referee refuses a peer that does not play its match with. */
const NotInThisMatch = Schema.Struct({
  reason: Schema.Literal("not in this match"),
});
export const Entry = Session.entry({ refusal: NotInThisMatch });

/**
 * A match a referee ended: where, on which map and from which seed, who won,
 * "" for nobody, and its last tick and hash.
 */
export interface Ended {
  readonly room: string;
  readonly map: string;
  readonly seed: number;
  readonly winner: string;
  readonly tick: number;
  readonly hash: number;
}

/** A party asks for a match with its ticket. */
const Ask = Schema.TaggedStruct("Ask", { ticket: Ticket });
/** A party that stops looking asks the matchmaker to withdraw its ticket. */
const Withdraw = Schema.TaggedStruct("Withdraw", {});
/** What a party says to the matchmaker. */
const Request = Schema.Union([Ask, Withdraw]);
type Request = typeof Request.Type;

/** The matchmaker put the party in a match, which it plays. */
const Matched = Schema.TaggedStruct("Matched", { match: MatchAddress });
/** The matchmaker withdrew the party's ticket: it plays no match of it. */
const Withdrawn = Schema.TaggedStruct("Withdrawn", {});
/** What the matchmaker answers a party. */
const Answer = Schema.Union([Matched, Withdrawn]);
type Answer = typeof Answer.Type;

const RequestJson = Schema.fromJsonString(Request);
const AnswerJson = Schema.fromJsonString(Answer);
const text = new TextDecoder();
const bytes = new TextEncoder();

/**
 * How often `find` and the matchmaker look at what arrived on the queue's
 * channel, in milliseconds. A room's channel hands over what arrived when it
 * is asked, and has no way to wait for the next message: both ask it ten
 * times a second.
 */
const LOOK_EVERY = 100;

/**
 * Asks the matchmaker for a match for a party, and hands back the address of
 * its room. Once `stop` ends, it asks the matchmaker to withdraw the ticket
 * instead, and hands back what the matchmaker answers: none, the ticket
 * withdrawn, or the match the matchmaker had already put the party in,
 * which the party plays. It says each again every two seconds until it is
 * answered, since the matchmaker hears nothing said before it was there.
 *
 * One fiber says both, in order: the matchmaker hears nothing of a party
 * after it withdrew, and so never puts in a match a party that withdrew.
 */
export const find = <R>(
  where: Matchmaking,
  ticket: Ticket,
  stop: Effect.Effect<unknown, never, R>
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const room = yield* joinRoom(where, where.queue, ticket.party);
      const channel = yield* room.channel(TICKETS);
      const encode = (request: Request) =>
        Effect.map(
          Effect.orDie(Schema.encodeEffect(RequestJson)(request)),
          (json) => bytes.encode(json)
        );
      const asks = yield* encode(Ask.make({ ticket }));
      const withdraws = yield* encode(Withdraw.make({}));
      let stopped = false;
      yield* Effect.forkScoped(
        Effect.andThen(
          stop,
          Effect.sync(() => {
            stopped = true;
          })
        )
      );
      let withdrawing = false;
      for (let looked = 0; ; looked++) {
        if (stopped && !withdrawing) {
          withdrawing = true;
          looked = 0;
        }
        if (looked % (2000 / LOOK_EVERY) === 0) {
          yield* channel.send(withdrawing ? withdraws : asks, {
            to: MATCHMAKER,
          });
        }
        for (const heard of yield* channel.receive()) {
          const answer =
            "bytes" in heard && heard.from === MATCHMAKER
              ? Schema.decodeOption(AnswerJson)(text.decode(heard.bytes))
              : Option.none<Answer>();
          if (Option.isNone(answer)) {
            continue;
          }
          if (answer.value._tag === "Matched") {
            return Option.some(answer.value.match);
          }
          if (withdrawing) {
            return Option.none<MatchAddress>();
          }
        }
        yield* Effect.sleep(LOOK_EVERY);
      }
    })
  );

/**
 * Orders a match in its own room until the race is over, then ends it for
 * every player, which stands on its last tick, tells `ended`, and lets the
 * room go.
 */
const referee = (
  relay: string,
  match: MatchAddress,
  rules: typeof Rules.Service,
  seed: number,
  ended: (match: Ended) => Effect.Effect<void>
) =>
  Effect.scoped(
    Effect.gen(function* () {
      const room = yield* Room.join({ relay, room: match.room, me: REFEREE });
      const live = yield* Session.host(Match, room, {
        channel: match.channel,
        hz: HZ,
        plays: false,
        entry: Entry,
        awayFor: AWAY_FOR,
        // Its players alone, each of which may come back after it dropped.
        admit: ({ peer }) =>
          match.players.includes(peer)
            ? Effect.void
            : Effect.fail(NotInThisMatch.make({ reason: "not in this match" })),
      }).pipe(
        Seed.withSeed(seed),
        Effect.provide(Resource.layer(Rules, rules))
      );
      // It ticks the match itself, not under a driver, so that it stands on
      // the tick the race ended on: it reads the course after each tick,
      // where a driver would tick on past it while it looked.
      let course = yield* live.app.read(Singleton.Read(Course));
      while (course.over === 0) {
        yield* Effect.sleep(1000 / HZ);
        yield* live.tick();
        course = yield* live.app.read(Singleton.Read(Course));
      }
      const last = {
        room: match.room,
        map: course.map,
        seed,
        winner: course.winner,
        tick: live.app.time.tick,
        hash: (yield* live.app.read(World)).hash(),
      };
      // Stands in for a defect of the kit: a player stops as it hears the
      // match ended, before the turns it has yet to run. The referee stands
      // on its last tick for half a second first, so that each player runs
      // every turn and ends on that tick.
      yield* Effect.sleep(500);
      yield* live.leave;
      yield* ended(last);
      // Stands in for a defect of the kit, which a room let go right after
      // `leave` has: it drops the word that the match ended, which the
      // socket has yet to write. A second is time to write it.
      yield* Effect.sleep("1 second");
    })
  );

/** What a party said that the matchmaker has yet to answer, or that it left. */
interface Arrived {
  readonly from: string;
  readonly said: Request | "left";
}

/**
 * The matchmaker, stepped by its caller: it hears what parties say in its
 * room and holds it, and `step` answers what one party said, or every
 * party, in the order it arrived. It puts two parties that want the same
 * map in one match, starts the match's referee, and answers each party with
 * the address of the match's room; it withdraws the ticket of a party that
 * asks, unless the party is in a match already, which it answers with; and
 * it drops the ticket of a party that left the room. It tells `ended` of
 * each match its referee ends. A caller steps it, or runs it, not both.
 */
export const stub = (
  where: Matchmaking,
  ended: (match: Ended) => Effect.Effect<void> = () => Effect.void
) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const room = yield* joinRoom(where, where.queue, MATCHMAKER);
    const tickets = yield* room.channel(TICKETS);
    const arrived: Arrived[] = [];
    const waiting: Ticket[] = [];
    // Each party's match while it plays, for a party that asks again, or
    // withdraws after it was put in it.
    const answered = new Map<string, MatchAddress>();
    let made = 0;

    const hear = Effect.gen(function* () {
      for (const heard of yield* tickets.receive()) {
        if ("left" in heard) {
          arrived.push({ from: heard.left, said: "left" });
        } else if ("bytes" in heard) {
          const said = Schema.decodeOption(RequestJson)(
            text.decode(heard.bytes)
          );
          if (Option.isSome(said)) {
            arrived.push({ from: heard.from, said: said.value });
          }
        }
      }
    });
    const answer = (party: string, said: Answer) =>
      Effect.flatMap(
        Effect.orDie(Schema.encodeEffect(AnswerJson)(said)),
        (json) => tickets.send(bytes.encode(json), { to: party })
      );
    const asks = (ticket: Ticket) =>
      Effect.gen(function* () {
        const other = waiting.find((one) => one.map === ticket.map);
        if (other === undefined) {
          waiting.push(ticket);
          return;
        }
        waiting.splice(waiting.indexOf(other), 1);
        const teams = [
          { team: "east", ticket: other },
          { team: "west", ticket },
        ];
        made += 1;
        const match: MatchAddress = {
          room: `${where.queue}-match-${made}`,
          host: REFEREE,
          channel: "race",
          map: ticket.map,
          players: teams.flatMap(({ ticket: { players } }) => players),
        };
        const runners = teams.flatMap(({ team, ticket: { players, colors } }) =>
          players.map((who) => ({ who, team, color: colors[who] ?? "red" }))
        );
        yield* Effect.forkIn(
          referee(
            where.relay,
            match,
            { map: ticket.map, runners },
            made,
            ended
          ).pipe(
            Effect.catchCause((cause) => Effect.logError(cause)),
            // The match is over: a party that asks again wants another.
            Effect.ensuring(
              Effect.sync(() => {
                for (const { ticket: one } of teams) {
                  answered.delete(one.party);
                }
              })
            )
          ),
          scope
        );
        for (const { ticket: one } of teams) {
          answered.set(one.party, match);
          yield* answer(one.party, Matched.make({ match }));
        }
      });
    const answers = ({ from, said }: Arrived) =>
      Effect.gen(function* () {
        const at = waiting.findIndex(({ party }) => party === from);
        if (said === "left") {
          if (at !== -1) {
            waiting.splice(at, 1);
          }
          return;
        }
        const known = answered.get(from);
        if (known !== undefined) {
          yield* answer(from, Matched.make({ match: known }));
          return;
        }
        switch (said._tag) {
          case "Withdraw": {
            if (at !== -1) {
              waiting.splice(at, 1);
            }
            yield* answer(from, Withdrawn.make({}));
            return;
          }
          case "Ask": {
            // A party asks again until it is answered: one that waits has
            // its ticket in already.
            if (at === -1 && said.ticket.party === from) {
              yield* asks(said.ticket);
            }
            return;
          }
          default: {
            const never: never = said;
            return never;
          }
        }
      });

    /** Waits until `party` said `said`, or left, and holds it for a step. */
    const heard = (party: string, said: Request["_tag"] | "left") =>
      Effect.gen(function* () {
        for (;;) {
          yield* hear;
          if (
            arrived.some(
              (one) =>
                one.from === party &&
                (one.said === "left" ? "left" : one.said._tag) === said
            )
          ) {
            return;
          }
          yield* Effect.sleep(LOOK_EVERY);
        }
      });
    /**
     * Answers what `party` said, or what every party said, in the order it
     * arrived, and holds the rest.
     */
    const step = (party?: string) =>
      Effect.gen(function* () {
        yield* hear;
        const now = arrived.filter(
          (one) => party === undefined || one.from === party
        );
        const rest = arrived.filter((one) => !now.includes(one));
        arrived.splice(0, arrived.length, ...rest);
        for (const one of now) {
          yield* answers(one);
        }
      });
    /** Steps it for every party ten times a second, until interrupted. */
    const run = Effect.forever(
      Effect.andThen(step(), Effect.sleep(LOOK_EVERY))
    );
    return { heard, step, run };
  });

/**
 * The matchmaker, until interrupted: the stub, stepped for every party ten
 * times a second.
 */
export const matchmaker = (
  where: Matchmaking,
  ended?: (match: Ended) => Effect.Effect<void>
) => Effect.flatMap(stub(where, ended), ({ run }) => run);
