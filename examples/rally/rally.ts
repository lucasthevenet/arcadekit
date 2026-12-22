/**
 * Slipstream on the scene tree: one racer per member of the match, the track they share, and the page that queues.
 *
 * The track is a `Scene.simulation`, so this one file serves the authority behind a link and the client in the page.
 * A racer is keyed by `Player.Id`, which is how each member's own boost reaches its own racer and nobody else's.
 *
 * The page above it is a local scene. It plays a practice match of the same simulation with `Session.local` while the
 * queue searches, and selects `Session.online` for the room the queue hands it. The search is a feed under a key, so
 * cancelling it releases the reservation the queue was holding.
 */
import { Context, Effect, Schema, type Scope, Stream } from "effect"
import { Actions, Event, Message, Player, Scene, Session } from "arcadekit"

export const Pad = Actions.actions("slipstream", {
  /** One press is one boost, by key, click or finger. */
  boost: Actions.button([Actions.key("Space"), Actions.press({ surface: true })])
})

export class Boost extends Message.player("Boost") {}
export class Boosted extends Event.make("Boosted", { by: Player.Id }) {}

/** How fast a boost leaves a racer. */
const faster = (speed: number) => Math.min(7, speed + 2)

const lane = Schema.Struct({ distance: Schema.Finite, speed: Schema.Finite, boosts: Schema.Int })
/** One racer, as the track and its views read it. */
export type Lane = typeof lane.Type

export const Racer = Scene.simulation({
  name: "Racer",
  key: Player.Id,
  model: lane,
  messages: [Boost],
  events: [Boosted],
  input: { boost: Pad.boost },
  shares: ({ model }) => model
})

export const RacerLogic = Racer.logic({
  init: () => ({ distance: 0, speed: 0, boosts: 0 }),
  update: { Boost: $ => $.evolve({ speed: faster, boosts: n => n + 1 }).emit(new Boosted({ by: $.player })) },
  press: { boost: $ => $.evolve({ speed: faster, boosts: n => n + 1 }).emit(new Boosted({ by: $.player })) },
  step: $ => $.evolve({ distance: d => d + 1 + $.model.speed, speed: speed => speed * 0.96 })
})

export const Arena = Scene.simulation({
  name: "Slipstream",
  props: Schema.Struct({ map: Schema.Literals(["training", "circuit"]) }),
  shares: ({ props }) => props
})

/** The track holds no state of its own: it is the roster of the match, as one racer per member. */
export const ArenaLogic = Arena.logic({
  uses: [Racer],
  children: ({ players }) => ({ racers: players.map(key => Scene.child(RacerLogic, { key })) })
})

export interface Group {
  readonly id: string
}
export type Playlist = "race"

export class Party extends Context.Service<Party, Group>()("Rally/Party") {}

export class Play extends Message.make("Play", { input: { playlist: Schema.Literal("race") } }) {}
export class CancelSearch extends Message.make("CancelSearch") {}
export class Leave extends Message.make("Leave") {}
/** The queue found a rival, and the room it named is ready to be joined. */
export class Found extends Message.make("Found", { input: { room: Schema.String } }) {}
/**
 * The search ended without a match, or the match this page was playing is over. `played` says whether there was a
 * match at all: a room the page never reached leaves the practice it was in alone.
 */
export class Parted extends Message.make("Parted", { input: { played: Schema.Boolean } }) {}

/**
 * The queue. It holds its reservation for as long as the feed runs, so `$.unwatch` cancels a search, and it only
 * names the room: the link itself reaches the tree through `Session.Transport`.
 */
export class Matchmaking extends Context.Service<Matchmaking, {
  readonly find: (party: Group, playlist: Playlist) => Stream.Stream<Found | Parted, never, Scope.Scope>
}>()("Rally/Matchmaking") {}

/** The one search this page ever runs at a time. */
const queue = "match"

const search = (playlist: Playlist) =>
  Stream.unwrap(Effect.gen(function*() {
    const party = yield* Party
    const matchmaking = yield* Matchmaking
    return matchmaking.find(party, playlist)
  }))

export const Rally = Scene.local({
  name: "Rally",
  model: Schema.Struct({
    /** The room of the match this page plays, or `null` while it only practises. */
    room: Schema.NullOr(Schema.String),
    searching: Schema.Boolean,
    /** How many matches this page has come back from. Each one leaves a fresh practice behind it. */
    runs: Schema.Int
  }),
  messages: [Play, CancelSearch, Leave, Found, Parted]
})

export const RallyLogic = Rally.logic({
  init: () => ({ room: null, searching: false, runs: 0 }),
  children: ({ model }) => ({
    // Practice stays playable through the search, holds its last frame while the match connects, and starts over
    // under a new key once that match is done.
    practice: Session.local(ArenaLogic, {
      props: { map: "training" }, key: "lap" + model.runs, frozen: model.room !== null
    }),
    race: model.room !== null && Session.online(ArenaLogic, { props: { map: "circuit" }, room: model.room, seats: 2 })
  }),
  update: {
    Play: ($, { playlist }) => $.evolve({ searching: true }).watch(queue, search(playlist)),
    CancelSearch: $ => $.evolve({ searching: false }).unwatch(queue),
    Leave: $ => $.evolve({ searching: false, room: null, runs: n => n + 1 }).unwatch(queue),
    // A match found after the search was cancelled belongs to nobody, so the page stays in practice.
    Found: ($, { room }) => $.model.searching ? $.evolve({ searching: false, room }) : $,
    Parted: ($, { played }) =>
      $.evolve({ searching: false, room: null, runs: n => n + Number(played) }).unwatch(queue)
  }
})
