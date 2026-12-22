/** Rally on the old runtime, for the tests of that runtime. Both go in phase 6. */
import { Context, Effect, Schema, type Scope } from "effect"
import { Message, Event, Scene, type Session, Tick } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { ClientHost } from "arcadekit/client"
import { Multiplayer } from "arcadekit/multiplayer"
import { Input } from "arcadekit"

class Boosted extends Event.make("Boosted", { slot: Schema.Int }) {}
export class Boost extends Message.player("Boost") {}

export const Arena = Scene.define({
  name: "Slipstream", clock: Tick.fixed(30), messages: [Boost],
  events: [Boosted],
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

export const OnlineArena = Multiplayer.define(ArenaLogic, { maxPlayers: 2 })
type Group = { readonly id: string }
type Playlist = "race"
type Assignment = ClientHost.Assignment<string, ClientHost.JoinError | Session.TickFailed>
export class Party extends Context.Service<Party, Group>()("Rally/Party") {}
export class Matchmaking extends Context.Service<Matchmaking, {
  readonly find: (party: Group, playlist: Playlist) =>
    Effect.Effect<Assignment, "QueueFailed", Scope.Scope>
}>()("Rally/Matchmaking") {}
export class Lobby extends Context.Service<Lobby, {
  readonly notify: (problem: "QueueFailed" | ClientHost.JoinError | ClientHost.Error | Session.TickFailed) => Effect.Effect<void>
}>()("Rally/Lobby") {}

export class Play extends Message.make("Play", { input: { playlist: Schema.Literal("race") } }) {}
export class CancelSearch extends Message.make("CancelSearch") {}
export class Leave extends Message.make("Leave") {}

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
  name: "Rally", clock: Tick.fixed(30), messages: [Play, CancelSearch, Leave],
  children: () => ({ arena })
})

export const RallyLogic = Rally.logic({
  update: {
    Play: ($, { playlist }) => $.run(arena.join(matchmake(playlist))),
    CancelSearch: $ => $.run(arena.cancelJoin()),
    Leave: $ => $.run(arena.leave())
  }
})

const track = (rivals: boolean) => Canvas.scene(ArenaLogic).make({
  size: [800, 360],
  profiles: [{
    name: "Controls",
    onPress: { Space: new Boost() },
    triggers: [Input.press(Input.mouse(), new Boost()), Input.press(Input.touch(), new Boost())]
  }],
  view: (h, model) => h.paint("draw", ctx => {
    ctx.canvas.dataset["map"] = h.props.map
    ctx.canvas.dataset["tick"] = String(h.tick)
    ctx.fillStyle = rivals ? "#292358" : "#103957"
    ctx.fillRect(0, 0, 800, 360)
    ctx.fillStyle = "#80f8cb"
    ctx.fillRect(model.distance % 800, rivals ? 305 : 231, 20, 10)
  })
})

const TrainingGround = track(false)
const RaceCircuit = track(true)

const ArenaHud = Browser.scene(ArenaLogic).make({
  view: (h, model) => h.div.class("hud").children(
    h.header(
      h.div(h.small("Rally  /  One shared track"), h.h1("Slipstream")),
      h.output(h.props.map === "training" ? "Solo · Training" : "Match · Circuit")
    ),
    h.footer(
      h.p("Tap the track or press Space to boost the mint racer."),
      h.strong.attrs({ id: "score" }).children(model.boosts + " boosts")
    )
  )
})

export const WebRally = Browser.scene(RallyLogic).make({
  view: h => {
    const { arena } = h.children
    return h.div(
      h.div.class("arena").children(
        arena(arena.hosted ? RaceCircuit : TrainingGround, {
          label: "Slipstream. Tap or press Space to boost the mint racer."
        }),
        arena(ArenaHud)
      ),
      arena.pending
        ? h.button.attrs({ id: "cancel" }).on("click", new CancelSearch()).children("Cancel search")
        : arena.hosted
        ? h.button.attrs({ id: "leave" }).on("click", new Leave()).children("Leave match")
        : h.button.attrs({ id: "play" }).on("click", new Play({ playlist: "race" })).children("Find match")
    )
  }
})
