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
 * A party asks for as long as it is in the queue's room. One that stops
 * asking, or whose leader goes, leaves the room, and the matchmaker drops
 * its ticket, so that no party is matched with one that is not coming.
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
}

/** What a party hands the matchmaker: its code, who plays, in which colors, and on which map. */
export const Ticket = Schema.Struct({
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

const TicketJson = Schema.fromJsonString(Ticket);
const AddressJson = Schema.fromJsonString(MatchAddress);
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
 * Asks the matchmaker for a match for a party, and waits for the address of
 * its room. It says the ticket again every two seconds until it is
 * answered, since the matchmaker hears nothing said before it was there.
 * Interrupted, it leaves the queue, and the matchmaker drops the ticket.
 */
export const find = (where: Matchmaking, ticket: Ticket) =>
  Effect.scoped(
    Effect.gen(function* () {
      const room = yield* Room.join({
        relay: where.relay,
        room: where.queue,
        me: ticket.party,
      });
      const channel = yield* room.channel(TICKETS);
      const said = bytes.encode(
        yield* Effect.orDie(Schema.encodeEffect(TicketJson)(ticket))
      );
      for (let looked = 0; ; looked++) {
        if (looked % (2000 / LOOK_EVERY) === 0) {
          yield* channel.send(said, { to: MATCHMAKER });
        }
        for (const heard of yield* channel.receive()) {
          if ("bytes" in heard && heard.from === MATCHMAKER) {
            const answer = Schema.decodeOption(AddressJson)(
              text.decode(heard.bytes)
            );
            if (Option.isSome(answer)) {
              return answer.value;
            }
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

/**
 * The matchmaker, until interrupted: it hears tickets in its room, puts two
 * parties that want the same map in one match, starts the match's referee,
 * and answers each party with the address of the match's room. It drops the
 * ticket of a party that left the room, and tells `ended` of each match its
 * referee ends.
 */
export const matchmaker = (
  where: Matchmaking,
  ended: (match: Ended) => Effect.Effect<void> = () => Effect.void
) =>
  Effect.gen(function* () {
    const room = yield* Room.join({
      relay: where.relay,
      room: where.queue,
      me: MATCHMAKER,
    });
    const tickets = yield* room.channel(TICKETS);
    const waiting: Ticket[] = [];
    // Each party's match while it plays, for a party that says its ticket
    // again.
    const answered = new Map<string, MatchAddress>();
    const answer = (party: string, match: MatchAddress) =>
      Effect.flatMap(
        Effect.orDie(Schema.encodeEffect(AddressJson)(match)),
        (json) => tickets.send(bytes.encode(json), { to: party })
      );
    for (let made = 0; ;) {
      for (const heard of yield* tickets.receive()) {
        if ("left" in heard) {
          const gone = waiting.findIndex(({ party }) => party === heard.left);
          if (gone !== -1) {
            waiting.splice(gone, 1);
          }
          continue;
        }
        const ticket =
          "bytes" in heard
            ? Schema.decodeOption(TicketJson)(text.decode(heard.bytes))
            : Option.none();
        if (Option.isNone(ticket)) {
          continue;
        }
        const { party, map } = ticket.value;
        const known = answered.get(party);
        if (known !== undefined) {
          yield* answer(party, known);
          continue;
        }
        if (waiting.some((one) => one.party === party)) {
          continue;
        }
        const other = waiting.find((one) => one.map === map);
        if (other === undefined) {
          waiting.push(ticket.value);
          continue;
        }
        waiting.splice(waiting.indexOf(other), 1);
        const teams = [
          { team: "east", ticket: other },
          { team: "west", ticket: ticket.value },
        ];
        made += 1;
        const match: MatchAddress = {
          room: `${where.queue}-match-${made}`,
          host: REFEREE,
          channel: "race",
          map,
          players: teams.flatMap(({ ticket: { players } }) => players),
        };
        const runners = teams.flatMap(({ team, ticket: { players, colors } }) =>
          players.map((who) => ({ who, team, color: colors[who] ?? "red" }))
        );
        yield* Effect.forkScoped(
          referee(where.relay, match, { map, runners }, made, ended).pipe(
            Effect.catchCause((cause) => Effect.logError(cause)),
            // The match is over: a party that asks again wants another.
            Effect.ensuring(
              Effect.sync(() => {
                for (const { ticket: one } of teams) {
                  answered.delete(one.party);
                }
              })
            )
          )
        );
        for (const { ticket: one } of teams) {
          answered.set(one.party, match);
          yield* answer(one.party, match);
        }
      }
      yield* Effect.sleep(LOOK_EVERY);
    }
  });
