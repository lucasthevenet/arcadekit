import { Arbitrary, Effect, Schema, type Scope } from "effect"
import { Input, Message, Player, Scene } from "arcadekit"
import { Leaks, Property, Story, TestDevices, TestNetwork } from "arcadekit/testing"
import type { Transport } from "arcadekit/transport"
import { Boosted, Race, RaceLogic } from "../examples/race/race.ts"

const you = Player.Id.make("you")
const Pad = Input.actions("Pad", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]), Go: Input.button([Input.key("Space")]),
  Dash: Input.choice({ by: Schema.Int })
})
class Tick extends Message.make("Tick") {}
class Close extends Message.authority("Close") {}
const Track = Scene.simulation({
  name: "Track", input: Pad, accepts: [Tick, Close], model: Schema.Struct({ mint: Schema.Int })
})
const TrackLogic = Track.logic({
  init: () => ({ mint: 0 }), on: { Tick: $ => $, Close: $ => $, Dash: ($, { by }) => $.evolve({ mint: n => n + by }) }
})
const Page = Scene.local({ name: "Page" })
const PageLogic = Page.logic({})

const choice = Arbitrary.Constant(Pad.Dash({ by: 1 }))
const checking = Property.check(TrackLogic, {
  choice, invariant: (now, before) => now.model(Track)!.mint >= before.model(Track)!.mint
})
Property.check(RaceLogic, { props: { runId: "one" }, scenes: [Race] })
const seats = TestDevices.seats({ actions: [Pad] })
const [frame] = seats.at(1, d => d.key("KeyD", true)).sample()
const move = Input.read(frame!, Pad.Move), go = Input.read(frame!, Pad.Go)
const story = Effect.runSync(Story.simulate(TrackLogic))
story.raise(you, Pad.Dash({ by: 1 }))
story.submit(Track, new Close())
const opening = TestNetwork.pair()
declare const link: Effect.Success<typeof opening>
export const transport: Transport.Connection = link.server
interface Meters { readonly meters: unique symbol }
declare const count: Effect.Effect<number, never, Meters>
const test = Leaks.check(t => t.acquireRelease("load", Effect.fail("timeout" as const), () => Effect.void), { count })
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
export type Checks = [
  Check<Equal<Effect.Error<typeof checking>, Property.Failure>>,
  Check<Equal<Effect.Services<typeof opening>, Scope.Scope>>,
  Check<Equal<typeof move, number>>,
  Check<Equal<typeof go, boolean>>,
  Check<Equal<Effect.Services<typeof test>, Meters>>,
  Check<Equal<Effect.Error<typeof test>, Leaks.Failure | "timeout">>
]
// @ts-expect-error Props are required even when a scene has no choices to generate
Property.check(RaceLogic)
// @ts-expect-error Wrong props
Property.run(RaceLogic, { seed: 0, roster: [], ticks: [] }, { props: { runId: 12 } })
// @ts-expect-error Only a simulation has generated play
Property.check(PageLogic)
// @ts-expect-error Wrong model
Property.check(TrackLogic, { invariant: now => now.model(Track)!.nonexistent })
// @ts-expect-error A message of another scene
story.submit(Track, new Boosted({ readyAt: 1 }))
// @ts-expect-error Only what a policy may send comes from outside, and a timer sends this one
story.submit(Track, new Tick())
// @ts-expect-error A choice carries its data
story.press(you, Pad.Dash)
// @ts-expect-error The data of a choice is checked
story.raise(you, Pad.Dash({ by: "one" }))
// @ts-expect-error A button is not a number
story.hold(you, Pad.Go, 1)
// @ts-expect-error An axis has no press
story.press(you, Pad.Move)
// @ts-expect-error A pair of keys drives an axis
Input.button([Input.keys("KeyA", "KeyD")])
// @ts-expect-error Standard gamepad names are checked
seats.button(0, "UpLeft", true)
// @ts-expect-error Probes must count resources
Leaks.check(() => Effect.void, { count: Effect.succeed("one") })
