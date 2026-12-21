import { Effect, Schema, type Scope } from "effect"
import * as ArcadeKit from "arcadekit"
import { Session, Policy, Scene } from "arcadekit"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { RelayScreen } from "../examples/relay/relay-canvas.ts"
import { Boost, Finished, Race } from "../examples/race/race.ts"
import { Lobby, Results, Start, WindRelay } from "../examples/relay/relay.ts"
import { Scores, type Unavailable } from "../examples/race/ranked.ts"
import { Rink } from "../examples/rink/rink.ts"

const prepare = Scene.prepare(Race, state => state.props.runId
  ? Effect.void : Effect.fail("no run" as const))
const submit = Policy.on(Race, Finished).make(({ event, props }) => Effect.gen(function*() {
  const scores = yield* Scores
  yield* scores.submit({ runId: props.runId, ticks: event.ticks, key: props.runId })
}))
const program = WindRelay.pipe(Scene.withPolicy(submit), Scene.withPreparation(prepare))
const opening = Session.open(program, {})
const restoring = Session.restore(program, "json")
type Check<T extends true> = T
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof opening>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<typeof opening>, "no run">>,
  Check<Equal<Effect.Services<typeof restoring>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<typeof restoring>, Session.InvalidCheckpoint | "no run">>,
  Check<Equal<Effect.Success<typeof restoring>, Effect.Success<typeof opening>>>,
  Check<Equal<Effect.Error<Effect.Success<typeof opening>["awaitExit"]>, Session.TickFailed | Unavailable>>
]

declare const match: Effect.Success<typeof opening>
// @ts-expect-error restored games retain the original seed
Session.restore(program, "json", { seed: 5 })
// @ts-expect-error checkpoints must be serialized
Session.restore(program, { runId: "wrong" })
// @ts-expect-error the parent model selects the active scene
match.transition
// @ts-expect-error stack commands are not part of the scene API
Scene.push
match.send(Race, new Boost())
match.read(({ current: active }) => {
  if (active.name === "Race") return active.state.model.charges
  if (active.name === "Results") return active.state.props.ticks
  // @ts-expect-error a menu has no race state
  return active.state.model.distance
})
// @ts-expect-error the message must belong to the selected scene
match.send(Lobby, new Boost())
// @ts-expect-error the scene must belong to this game
match.send(Rink, new Start({ runId: "other" }))
// @ts-expect-error target props are checked by the scene builder
Scene.child(Race, { props: { runId: 4 } })
// @ts-expect-error required props
Scene.child(Results, { props: { runId: "3" } })
// @ts-expect-error statuses form a closed set
Scene.child(Rink, { props: {}, status: "hidden" })
// @ts-expect-error wrong initial props
Session.open(WindRelay, { runId: "race" })
// @ts-expect-error a child only exposes the facts it declares
Scene.child(Race, { props: { runId: "test" }, onEmit: { Unknown: () => undefined } })
// @ts-expect-error the child has no events
Scene.child(Lobby, { props: {}, onEmit: { Finished: () => undefined } })
// @ts-expect-error an object must handle all of Race's event tags
Scene.child(Race, { props: { runId: "test" }, onEmit: { Finished: () => undefined } })
// @ts-expect-error callbacks get the event alone
Scene.child(Race, { props: { runId: "test" }, onEmit: (_, child) => child })
// @ts-expect-error child reactions must be synchronous
Scene.child(Race, { props: { runId: "test" }, onEmit: async () => undefined })
class ShowResults extends ArcadeKit.Message.make("ShowResults", { input: { ticks: Schema.Int } }) {}
class Press extends ArcadeKit.Message.player("Press") {}
const race = Scene.child(Race, {
  props: { runId: "test" },
  onEmit: {
    Boosted: () => undefined, CoolingDown: () => undefined, Empty: () => undefined,
    RaceOver: () => new Start({ runId: "next" }),
    Finished(event) {
      // @ts-expect-error Finished carries ticks, not distance
      event.distance
      return new ShowResults({ ticks: event.ticks })
    }
  }
})
Scene.define({
  name: "ResultsBoard", model: Schema.Int, messages: [Start, ShowResults],
  children: ({ model }) => ({ race: model === 0 && race })
}).logic({ init: () => 0, update: { Start: () => 0, ShowResults: (_, { ticks }) => ticks } })
Scene.define({
  name: "IgnoreAll",
  children: () => ({ race: Scene.child(Race, { props: { runId: "test" }, onEmit: () => undefined }) })
}).logic({})
// @ts-expect-error the receiving scene must declare ShowResults
Scene.define({ name: "Unknown", messages: [Start], children: () => ({ race }) })
// @ts-expect-error a callback may only produce the parent's messages
Scene.define({ name: "Bad", children: () => ({ race: Scene.child(Race, { props: { runId: "test" }, onEmit: () => new Boost() }) }) })
const impersonate = Scene.child(Race, { props: { runId: "test" }, onEmit: () => new Press() })
// @ts-expect-error a child event cannot impersonate a player
Scene.define({ name: "Player", messages: [Press], children: () => ({ race: impersonate }) })
const notification = Scene.child(Race, { props: { runId: "test" }, onEmit: () => new ArcadeKit.Player.RosterChanged({
  changes: [{ slot: 0, previous: { slot: 0, member: null, present: false }, current: { slot: 0, member: ArcadeKit.Player.Id.make("p1"), present: true } }]
}) })
// @ts-expect-error a child event cannot impersonate the engine
Scene.define({ name: "Engine", messages: [ArcadeKit.Player.RosterChanged], children: () => ({ race: notification }) })
// @ts-expect-error required child props
Scene.child(Race, { props: {} })
// @ts-expect-error policy belongs to a scene outside this game
Lobby.pipe(Scene.withPolicy(submit))
// @ts-expect-error preparation belongs to a scene outside this game
WindRelay.pipe(Scene.withPreparation(Scene.prepare(Rink, Effect.void)))
// @ts-expect-error missing services
Effect.runPromise(Effect.scoped(opening))

declare const canvas: HTMLCanvasElement
const screen = Canvas.scene(program).make({
  size: [480, 160], view: h => h.children.lobby(Canvas.scene(Lobby).make({ view: () => [] }))
})
const mounted = BrowserHost.mountEffect(screen, {}, canvas)
const resumed = BrowserHost.restore(screen, "json", canvas)
export type BrowserChecks = [
  Check<Equal<Effect.Services<typeof resumed>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Success<typeof resumed>, Effect.Success<typeof mounted>>>,
  Check<Equal<Effect.Error<typeof resumed>, Session.InvalidCheckpoint | BrowserHost.CanvasUnavailable | "no run">>,
  Check<Equal<Effect.Services<typeof mounted>, Scores | Scope.Scope>>,
  Check<Equal<Effect.Error<typeof mounted>, BrowserHost.CanvasUnavailable | "no run">>
]
const menu = Canvas.scene(Lobby).make({ view: () => [] })
// @ts-expect-error a child without a surface size cannot be mounted as a root
BrowserHost.mountEffect(menu, {}, canvas)
Canvas.scene(WindRelay).make({
  view: h => [
    // @ts-expect-error the race binding expects Race logic
    h.children.race(menu),
    // @ts-expect-error there is no such binding
    h.children.missing(menu),
    // @ts-expect-error the lobby and its parent cannot boost
    h.children.lobby(menu, { profiles: [{ name: "Shortcuts", onPress: { Enter: new Boost() } }] })
  ]
})
// @ts-expect-error no steer field in the race
match.step({ Race: { steer: 1 } })
// @ts-expect-error the lobby takes no props
BrowserHost.mountEffect(RelayScreen, { runId: "bad" }, canvas)
// @ts-expect-error the host owns the tick driver
Effect.map(mounted, handle => handle.step())
// @ts-expect-error restoring on a canvas still gives the host exclusive control over ticks
Effect.map(resumed, handle => handle.step())

const rinkGame = Scene.define({
  name: "Rinks", children: () => ({ rink: Scene.child(Rink, { props: {} }) })
}).logic({})
const rink = Session.open(rinkGame, {})
Effect.map(rink, handle => handle.step({ Rink: { steer: 0.8 } }))
// @ts-expect-error input must match the selected scene's layout
Effect.map(rink, handle => handle.step({ Rink: { steer: false } }))

// Attaching a reusable view does not consume the session's loader services or errors.
BrowserHost.attach(Browser.scene(WindRelay).make({ view: h => h.main() }), match, canvas)
const web = Browser.scene(program).make({ view: h => h.main() })
const live = BrowserHost.mountEffect(web, {}, canvas)
const play = Session.start(program, {})
Effect.map(live, handle => handle.send(WindRelay, new Start({ runId: "configured" })))
export type DirectChecks = [
  Check<Equal<Effect.Services<typeof live>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<typeof live>, "no run" | BrowserHost.CanvasUnavailable | Session.Closed>>,
  Check<Equal<Extract<Effect.Error<Effect.Success<typeof live>["awaitExit"]>, Unavailable>, Unavailable>>,
  Check<Equal<"Simulation" extends keyof typeof ArcadeKit ? true : false, false>>,
  Check<Equal<"game" extends keyof typeof Canvas ? true : false, false>>,
  Check<Equal<"views" extends keyof typeof RelayScreen ? true : false, false>>,
  Check<Equal<Effect.Error<Effect.Success<typeof play>["awaitExit"]>, Session.TickFailed | Unavailable>>
]
// @ts-expect-error the policy targets a different scene
Lobby.pipe(Scene.withPolicy(submit))
// @ts-expect-error the preparation targets a different tree
program.pipe(Scene.withPreparation(Scene.resources(Rink, () => Effect.void)))

Canvas.scene(Race).make({
  view: (h, model) => {
    // @ts-expect-error the second argument is the model
    void model.model
    // @ts-expect-error model is only available as the second argument
    void h.model
    // @ts-expect-error leaf views have no named children
    void h.children.race
    return model.charges ? h.text("run", {
      x: 0, y: 0, font: "12px sans-serif", fill: "#fff", value: h.props.runId
    }) : null
  }
})

const gameView = Canvas.scene(Race).make({ view: () => null })
Canvas.scene(WindRelay).make({
  view: (h, model) => {
    // @ts-expect-error Canvas has no parent drawing wrapper
    void h.draw
    // @ts-expect-error parent helpers follow the same model convention
    void h.model
    // @ts-expect-error only declared names are available
    void h.children.track
    // @ts-expect-error a race view cannot occupy the lobby
    h.children.lobby(gameView)
    // @ts-expect-error shortcuts target messages belonging to the parent or child
    h.children.lobby(Canvas.scene(Lobby).make({ view: () => null }), { profiles: [{ name: "Shortcuts", onPress: { Enter: new Boost() } }] })
    const race = h.children.race
    return [
      race.active && race.status === "active" ? race(gameView) : null,
      race.hosted || race.pending ? h.text("online", {
        x: 0, y: h.tick, font: "12px sans-serif", fill: "white", value: model._tag
      }) : null
    ]
  }
})
