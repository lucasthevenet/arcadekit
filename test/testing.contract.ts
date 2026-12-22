import { Arbitrary, Effect, Schema, type Scope } from "effect"
import { Actions, Message, Player, Scene } from "arcadekit"
import { Leaks, SceneProperty, Story, TestDevices, TestNetwork } from "arcadekit/testing"
import type { Transport } from "arcadekit/transport"
import { Boost, Race, RaceLogic } from "../examples/race/race.ts"

const you = Player.Id.make("you")
const Pad = Actions.actions("pad", {
  move: Actions.axis([Actions.keys("KeyA", "KeyD")]), go: Actions.button([Actions.key("Space")])
})
class Tick extends Message.make("Tick") {}
class Dash extends Message.player("Dash") {}
const Track = Scene.simulation({
  name: "Track", input: Pad, messages: [Tick, Dash], model: Schema.Struct({ mint: Schema.Int })
})
const TrackLogic = Track.logic({ init: () => ({ mint: 0 }), update: { Tick: $ => $, Dash: $ => $ } })
const Page = Scene.local({ name: "Page" })
const PageLogic = Page.logic({})

const post = Arbitrary.Constant({ scene: Track.name, message: new Dash() })
const checking = SceneProperty.check(TrackLogic, {
  post, invariant: (now, before) => now.model(Track)!.mint >= before.model(Track)!.mint
})
SceneProperty.check(RaceLogic, { props: { runId: "one" }, scenes: [Race] })
const seats = TestDevices.seats({ actions: [Pad] })
const [frame] = seats.at(1, d => d.key("KeyD", true)).sample()
const move = Actions.read(frame!, Pad.move), go = Actions.read(frame!, Pad.go)
const story = Story.simulate(TrackLogic)
story.submit(you, Track, new Dash())
const opening = TestNetwork.pair()
declare const link: Effect.Success<typeof opening>
export const transport: Transport.Connection = link.server
interface Meters { readonly meters: unique symbol }
declare const count: Effect.Effect<number, never, Meters>
const test = Leaks.check(t => t.acquireRelease("load", Effect.fail("timeout" as const), () => Effect.void), { count })
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
export type Checks = [
  Check<Equal<Effect.Error<typeof checking>, SceneProperty.Failure>>,
  Check<Equal<Effect.Services<typeof opening>, Scope.Scope>>,
  Check<Equal<typeof move, number>>,
  Check<Equal<typeof go, boolean>>,
  Check<Equal<Effect.Services<typeof test>, Meters>>,
  Check<Equal<Effect.Error<typeof test>, Leaks.Failure | "timeout">>
]
// @ts-expect-error Props are required even when generated messages are empty
SceneProperty.check(RaceLogic)
// @ts-expect-error Wrong props
SceneProperty.run(RaceLogic, { seed: 0, roster: [], ticks: [] }, { props: { runId: 12 } })
// @ts-expect-error Only a simulation has generated play
SceneProperty.check(PageLogic)
// @ts-expect-error Wrong model
SceneProperty.check(TrackLogic, { invariant: now => now.model(Track)!.nonexistent })
// @ts-expect-error A message of another scene
story.submit(you, Track, new Boost())
// @ts-expect-error A player cannot send what a timer sends
story.submit(you, Track, new Tick())
// @ts-expect-error A button is not a number
story.hold(you, Pad.go, 1)
// @ts-expect-error An axis has no press
story.press(you, Pad.move)
// @ts-expect-error A pair of keys drives an axis
Actions.button([Actions.keys("KeyA", "KeyD")])
// @ts-expect-error Standard gamepad names are checked
seats.button(0, "UpLeft", true)
// @ts-expect-error Probes must count resources
Leaks.check(() => Effect.void, { count: Effect.succeed("one") })
