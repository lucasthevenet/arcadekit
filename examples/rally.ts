import { Context, Effect, Schema, type Scope } from "effect"
import { Action, Event, Game, type Player, Scene, Session, Simulation, Tick } from "arcadekit"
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
  decide: { Boost: ({ player }) => [new Boosted(player)] },
  evolve: {
    Boosted: (m, { slot }) => slot === 0
      ? { ...m, speed: Math.min(7, m.speed + 2), boosts: m.boosts + 1 }
      : { ...m, rivalSpeed: Math.min(7, m.rivalSpeed + 2) }
  },
  step: ({ model: m }) => ({
    ...m, distance: m.distance + 1 + m.speed, speed: m.speed * 0.96,
    rival: m.rival + 1 + m.rivalSpeed, rivalSpeed: m.rivalSpeed * 0.96
  })
})

export const OnlineArena = Multiplayer.define(Simulation.fromScene(Arena), { maxPlayers: 2, input: {} })
type D = typeof Arena.spec
export type Gameplay = Pick<Session.Session<D>, "read" | "stop"> & {
  readonly player: Player.Player<D, Multiplayer.InvalidPacket, Multiplayer.Expired>
}
type Group = { readonly id: string }
export type Playlist = "race" | "queue-error" | "bad-snapshot"
type Assignment = ClientHost.Assignment<string, ClientHost.JoinError | Simulation.TickFailed>
export class Party extends Context.Service<Party, {
  readonly open: Effect.Effect<Group, never, Scope.Scope>
}>()("Rally/Party") {}
export class Matchmaking extends Context.Service<Matchmaking, {
  readonly find: (party: Group, playlist: Playlist) =>
    Effect.Effect<Assignment | undefined, "QueueFailed", Scope.Scope>
}>()("Rally/Matchmaking") {}
export class Lobby extends Context.Service<Lobby, {
  readonly view: Game.View<Gameplay, "Unavailable">
  readonly awaitPlay: Effect.Effect<Playlist>
  readonly notify: (problem: "QueueFailed" | ClientHost.JoinError | ClientHost.Error) => Effect.Effect<void>
}>()("Rally/Lobby") {}

export const Rally = Effect.gen(function*() {
  const party = yield* (yield* Party).open
  const lobby = yield* Lobby
  const queue = yield* Matchmaking
  const screen = yield* Game.viewport(lobby.view)
  const practice = Session.start(Arena, { map: "training" })

  yield* screen.show(practice)
  while (true) {
    const playlist = yield* lobby.awaitPlay
    const search = yield* Effect.result(Effect.scoped(queue.find(party, playlist)))
    if (search._tag === "Failure") {
      yield* lobby.notify(search.failure)
      continue
    }
    if (search.success === undefined) continue

    const joined = yield* Effect.result(screen.show(ClientHost.join(OnlineArena, search.success)))
    if (joined._tag === "Failure") {
      yield* lobby.notify(joined.failure)
      continue
    }
    const exit = yield* Effect.result(joined.success.awaitExit)
    yield* screen.show(practice)
    if (exit._tag === "Failure") yield* lobby.notify(exit.failure)
  }
}).pipe(Effect.scoped)
