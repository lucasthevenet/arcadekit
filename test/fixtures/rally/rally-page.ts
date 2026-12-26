/**
 * The page of Slipstream: the track, the HTML around it, and the queue for a match.
 *
 * It plays a practice match with `Session.local` while the queue searches, and opens `Session.online` for the room the
 * queue names. A search is a node, so ending it releases the reservation it held.
 */
import { Context, Effect, type Scope, Stream } from "effect"
import { Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Arena, ArenaGame } from "./rally.ts"
import { sides, Track } from "./rally-track.ts"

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
    const match = yield* Session.add("Match", Session.local(ArenaGame, { props: { map: "training" } }), { frozen })
    yield* Track.add("Track", { match })
    return { match }
  })
}) {}

/** The match the queue found. */
export class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*({ room }: { readonly room: string }) {
    const race = Session.online(ArenaGame, { props: { map: "circuit" }, room, seats: 2 })
    const match = yield* Session.add("Match", race)
    yield* Track.add("Track", { match })
    return { room, match }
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

/** What the match says of itself, above its track and below it. */
const Heading = Browser.node(Arena, (h, { map }) => h.header(
  h.div(h.small("Rally  /  One shared track"), h.h1("Slipstream")),
  h.output(map === "circuit" ? "Match · Circuit" : "Solo · Training")
))
const Boosts = Browser.node(Arena, (h, { lanes }) => Effect.map(lanes, lanes => h.footer(
  h.p("Tap the track or press Space to boost the mint racer."),
  h.strong.attr("id", "score").children(sides(lanes, h.seats[0]?.player).you.boosts + " boosts")
)))

/** The track with the page furniture around it, once there is a match to show. */
const screenOf = <T extends typeof Practice | typeof Race>(type: T) => {
  const track = Browser.surface(type, { size: [800, 360] })
  return Browser.node(type, Effect.fnUntraced(function*(h, { match }) {
    if ((yield* match.link).status !== "live") return h.text("")
    return h.div.class("hud").children(
      h.session(match, Heading),
      h.viewport(track, { label: "Slipstream. Tap or press Space to boost the mint racer." }),
      h.session(match, Boosts)
    )
  }))
}
const PracticeScreen = screenOf(Practice), RaceScreen = screenOf(Race)

export const WebRally = Browser.node(Rally, Effect.fnUntraced(function*(h, rally) {
  const race = yield* rally.race
  const live = race !== undefined && (yield* race.match.link).status === "live"
  return h.div(
    // One track is on screen at a time: the match once its link is live, and practice until then.
    h.div.class("arena").attr("data-lap", String(yield* rally.runs))
      .children(...h.nodes(live ? RaceScreen : PracticeScreen)),
    race !== undefined ? h.button.attr("id", "leave").on("click", rally.leave).children("Leave match")
      : (yield* rally.searching) ? h.button.attr("id", "cancel").on("click", rally.cancel).children("Cancel search")
      : h.button.attr("id", "play").on("click", rally.play).children("Find match")
  )
}))
