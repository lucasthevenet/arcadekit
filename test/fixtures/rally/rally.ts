/**
 * Slipstream: a racer for each member of the match, the track they share, and the page that queues for one.
 *
 * The track is a simulation, so this one file serves the authority behind a link and the client in the page. A racer
 * knows its own player, which is how each member's boost reaches its own racer and nobody else's.
 *
 * The page above it plays a practice match of the same game with `Session.local` while the queue searches, and opens
 * `Session.online` for the room the queue names. A search is a node, so ending it releases the reservation it held.
 */
import { Context, Effect, type Scope, Stream } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"

export const Pad = Input.actions("Slipstream", {
  /** One press is one boost, by key, click or finger. */
  Boost: Input.button([Input.key("Space"), Input.press({ surface: true })])
})

export class Boosted extends Message.make("Boosted", { by: Player.Id }) {}

// ---------------------------------------------------------------------------------------------------------------------
// The match
// ---------------------------------------------------------------------------------------------------------------------

/** One racer, as the views read it. The distance is in metres and the speed in metres a second. */
export interface Lane {
  readonly player: Player.Id
  readonly distance: number
  readonly speed: number
  readonly boosts: number
}

export class Racer extends Node.Service<Racer>()("Racer", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const distance = yield* Node.state(0), speed = yield* Node.state(0), boosts = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Pad.Boost, player), Effect.fnUntraced(function*() {
      yield* speed.update(v => Math.min(210, v + 60))
      yield* boosts.update(n => n + 1)
      yield* Node.announce(new Boosted({ by: player }))
    }))
    // It rolls at a steady pace, and what a boost added wears off.
    yield* Node.process(Effect.gen(function*() {
      const dt = yield* Node.delta, now = yield* speed.get
      yield* distance.update(d => d + (30 + now) * dt)
      yield* speed.set(now * (1 - 1.2 * dt))
    }))
    return {
      lane: Effect.map(Effect.all({ distance: distance.get, speed: speed.get, boosts: boosts.get }),
        (now): Lane => ({ player, ...now }))
    }
  })
}) {}

/** The track holds no state of its own: it is the members of the match, as one racer each. */
export class Arena extends Node.Service<Arena>()("Slipstream", {
  make: Effect.fnUntraced(function*({ map }: { readonly map: "training" | "circuit" }) {
    const racers = yield* Node.group("Racers", Racer)
    yield* Node.connect(Node.joined, player => racers.spawn({ player }))
    yield* Node.connect(Node.left, player => racers.free(racer => racer.player === player))
    return { map, lanes: Effect.flatMap(racers.all, all => Effect.forEach(all, racer => racer.lane)) }
  })
}) {}

export const ArenaGame = Node.simulation(Arena, { input: [Pad], emits: [Boosted] })

// ---------------------------------------------------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------------------------------------------------

export interface Group {
  readonly id: string
}
export type Playlist = "race"

export class Party extends Context.Service<Party, Group>()("Rally/Party") {}

/**
 * What the queue tells a search: it found a rival and this room is ready to be joined, or it is over. `played` says
 * whether there was a match at all. A room the page never reached leaves the practice it was in alone.
 */
export type News =
  | { readonly _tag: "Found"; readonly room: string }
  | { readonly _tag: "Parted"; readonly played: boolean }

/**
 * The queue. It holds its reservation for as long as somebody listens, and it only names the room: the link itself
 * reaches the page through `Session.Transport`.
 */
export class Matchmaking extends Context.Service<Matchmaking, {
  readonly find: (party: Group, playlist: Playlist) => Stream.Stream<News, never, Scope.Scope>
}>()("Rally/Matchmaking") {}

/** A match of this page alone, to play while the queue searches. */
export class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.fnUntraced(function*({ frozen }: { readonly frozen: Effect.Effect<boolean> }) {
    return { match: yield* Session.add("Match", Session.local(ArenaGame, { props: { map: "training" } }), { frozen }) }
  })
}) {}

/** The match the queue found. */
export class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*({ room }: { readonly room: string }) {
    const race = Session.online(ArenaGame, { props: { map: "circuit" }, room, seats: 2 })
    return { room, match: yield* Session.add("Match", race) }
  })
}) {}

/** One turn in the queue, and the race that comes of it. Without this node the reservation and the race are gone. */
export class Search extends Node.Service<Search>()("Search", {
  make: Effect.fnUntraced(function*({ playlist }: { readonly playlist: Playlist }) {
    const races = yield* Node.group("Races", Race)
    const parted = yield* Node.signal<{ readonly played: boolean }>()
    yield* Node.fork(Effect.scoped(Effect.gen(function*() {
      const party = yield* Party, { find } = yield* Matchmaking
      yield* Stream.runForEach(find(party, playlist), news =>
        news._tag === "Found" ? races.spawn({ room: news.room }) : parted.emit(news))
    })))
    return { parted, race: Effect.map(races.all, ([race]) => race) }
  })
}) {}

export class Rally extends Node.Service<Rally>()("Rally", {
  make: Effect.fnUntraced(function*() {
    /** How many matches this page has come back from. Each one leaves a fresh practice behind it. */
    const runs = yield* Node.state(0)
    const searches = yield* Node.group("Searches", Search, ({ parted }) =>
      Node.connect(parted, ({ played }): Effect.Effect<void> => played ? home : searches.free()))
    const race = Effect.flatMap(searches.all, ([search]) => search?.race ?? Effect.succeed(undefined))
    const practices = yield* Node.group("Practices", Practice)
    // Practice stays playable through the search, holds its last frame while the match is on, and starts over after it.
    const practise = practices.spawn({ frozen: Effect.map(race, race => race !== undefined) })
    const home: Effect.Effect<void> = Effect.all([
      searches.free(), runs.update(n => n + 1), practices.free(), practise
    ], { discard: true })
    yield* practise
    return {
      runs: runs.get, race, practice: Effect.map(practices.all, all => all[0]!),
      searching: Effect.map(Effect.all([searches.all, race]), ([searches, race]) => searches.length > 0 && !race),
      play: Effect.asVoid(searches.spawn({ playlist: "race" })), cancel: searches.free(), leave: home
    }
  })
}) {}
