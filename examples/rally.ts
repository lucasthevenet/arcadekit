import { Context, Effect, Schema, type Scope } from "effect"
import { Action, Event, Scene, type Session, Simulation, Tick } from "arcadekit"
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
})

export const ArenaLogic = Arena.logic({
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

export const OnlineArena = Multiplayer.define(Simulation.fromScene(ArenaLogic), { maxPlayers: 2, input: {} })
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

const matchmake = (playlist: Playlist) => Effect.gen(function*() {
  const party = yield* Party
  const lobby = yield* Lobby
  const queue = yield* Matchmaking
  const assignment = yield* Effect.scoped(queue.find(party, playlist)).pipe(Effect.tapError(lobby.notify))
  const match = yield* ClientHost.join(OnlineArena, assignment).pipe(Effect.tapError(lobby.notify))
  return { ...match, awaitExit: match.awaitExit.pipe(Effect.tapError(lobby.notify)) }
})

const arena = Scene.child(ArenaLogic, { props: { map: "training" } })
export type RallySession = Session.Managed<Session.Match<typeof RallyLogic | typeof ArenaLogic>, never>

export const Rally = Scene.define({
  name: "Rally", clock: Tick.fixed(30), actions: [Play, CancelSearch, Leave],
  children: () => ({ arena })
})

export const RallyLogic = Rally.logic({
  update: {
    Play: ($, { playlist }) => $.run(arena.join(matchmake(playlist))),
    CancelSearch: $ => $.run(arena.cancelJoin()),
    Leave: $ => $.run(arena.leave())
  }
})
