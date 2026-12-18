import { Context, Effect, Schema, type Scope } from "effect"
import { Action, Event, Scene, type Session, Simulation, Tick } from "arcadekit"
import { track } from "./rally-track.ts"
import { ClientHost } from "arcadekit/client"
import { Multiplayer } from "arcadekit/multiplayer"

class Boosted extends Event.make("Boosted", { slot: Schema.Int }) {}
export class Boost extends Action.player("Boost", { events: [Boosted] }) {}

export const Arena = Scene.define({
  name: "Slipstream", clock: Tick.fixed(30), actions: [Boost],
  props: Schema.Struct({ map: Schema.Literals(["training", "circuit"]) }),
  model: Schema.Struct({
    distance: Schema.Finite, speed: Schema.Finite, boosts: Schema.Int,
    rival: Schema.Finite, rivalSpeed: Schema.Finite
  })
}).logic({
  init: () => ({ distance: 0, speed: 0, boosts: 0, rival: 0, rivalSpeed: 0 }),
  update: {
    Boost: $ => {
      const { model: m, player } = $
      return $.set(player.slot === 0
        ? { ...m, speed: Math.min(7, m.speed + 2), boosts: m.boosts + 1 }
        : { ...m, rivalSpeed: Math.min(7, m.rivalSpeed + 2) }
      ).emit(new Boosted(player))
    }
  },
  step: ({ model: m }) => ({
    ...m, distance: m.distance + 1 + m.speed, speed: m.speed * 0.96,
    rival: m.rival + 1 + m.rivalSpeed, rivalSpeed: m.rivalSpeed * 0.96
  })
})

export const OnlineArena = Multiplayer.define(Simulation.fromScene(Arena), { maxPlayers: 2, input: {} })
type Group = { readonly id: string }
type Playlist = "race"
type Assignment = ClientHost.Assignment<string, ClientHost.JoinError | Simulation.TickFailed>
export class Party extends Context.Service<Party, Group>()("Rally/Party") {}
export class Matchmaking extends Context.Service<Matchmaking, {
  readonly find: (party: Group, playlist: Playlist) =>
    Effect.Effect<Assignment, "QueueFailed", Scope.Scope>
}>()("Rally/Matchmaking") {}
export class Lobby extends Context.Service<Lobby, {
  readonly notify: (problem: "QueueFailed" | ClientHost.JoinError | ClientHost.Error | Simulation.TickFailed) => Effect.Effect<void>
}>()("Rally/Lobby") {}

export class Play extends Action.make("Play", { input: { playlist: Schema.Literal("race") } }) {}
export class CancelSearch extends Action.make("CancelSearch") {}
export class Leave extends Action.make("Leave") {}

const joinRace = (playlist: Playlist) => Effect.gen(function*() {
  const party = yield* Party
  const lobby = yield* Lobby
  const queue = yield* Matchmaking
  const assignment = yield* Effect.scoped(queue.find(party, playlist)).pipe(Effect.tapError(lobby.notify))
  const match = yield* ClientHost.join(OnlineArena, assignment).pipe(Effect.tapError(lobby.notify))
  return { ...match, awaitExit: match.awaitExit.pipe(Effect.tapError(lobby.notify)) }
})

const practice = Scene.child(Arena, { props: { map: "training" } })
const race = (playlist: Playlist) => Scene.child(Arena, {
  session: joinRace(playlist),
  onExit: () => Scene.replace(practice)
})

const spec = { name: "Rally", actions: [Play, CancelSearch, Leave] } as const
export type RallySession = Session.Managed<Session.Match<typeof Rally | typeof Arena>, never>

export const Rally = Scene.define(spec).logic({
  initial: practice,
  restoreChild: { Slipstream: ({ map }: Scene.Props<typeof Arena.spec>) => map === "training" ? practice : race("race") },
  update: {
    Play: ($, { playlist }) => $.run(Scene.replace(race(playlist))),
    CancelSearch: $ => $.run(Scene.cancelPending()),
    Leave: $ => $.run(Scene.replace(practice))
  },
  view: track
})
