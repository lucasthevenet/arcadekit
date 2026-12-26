import { Arbitrary, Effect, Schema, type Scope } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Leaks, Property, Story, TestDevices, TestNetwork } from "arcadekit/testing"
import type { Transport } from "arcadekit/transport"

const you = Player.Id.make("you")
const Pad = Input.actions("Pad", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]), Go: Input.button([Input.key("Space")]),
  Dash: Input.choice({ by: Schema.Int })
})
class Close extends Message.authority("Close") {}
class Boosted extends Message.make("Boosted") {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const mint = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Pad.Dash), ({ data }) => mint.update(n => n + data.by))
    yield* Node.connect(Node.told(Close), () => mint.set(0))
    return { mint: mint.get }
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad], accepts: [Close] })
/** A game that needs to be told which run it is. */
class Run extends Node.Service<Run>()("Run", {
  make: ({ runId }: { readonly runId: string }) => Effect.succeed({ runId })
}) {}
const RunGame = Node.simulation(Run)
class Page extends Node.Service<Page>()("Page", {
  make: () => Effect.map(Session.add("Track", Session.local(TrackGame)), track => ({ track }))
}) {}

const choice = Arbitrary.Constant(Pad.Dash({ by: 1 }))
const checking = Property.check(TrackGame, {
  choice, invariant: (now, before) => now.read(track => track.mint) >= before.read(track => track.mint)
})
Property.check(RunGame, { props: { runId: "one" } })
const seats = TestDevices.seats({ actions: [Pad] })
const [frame] = seats.at(1, d => d.key("KeyD", true)).sample()
const move = Input.read(frame!, Pad.Move), go = Input.read(frame!, Pad.Go)
const story = Effect.runSync(Story.simulate(TrackGame))
story.raise(you, Pad.Dash({ by: 1 }))
story.submit(new Close())
const mint = story.read(track => track.mint)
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
  Check<Equal<typeof mint, number>>,
  Check<Equal<Effect.Services<typeof test>, Meters>>,
  Check<Equal<Effect.Error<typeof test>, Leaks.Failure | "timeout">>
]
// @ts-expect-error Props are required even when a game has no choices to generate
Property.check(RunGame)
// @ts-expect-error Wrong props
Property.run(RunGame, { seed: 0, roster: [], ticks: [] }, { props: { runId: 12 } })
// @ts-expect-error A page is no game, so nothing generates play for it
Property.check(Page)
// @ts-expect-error Nor can it be made one, because a game cannot hold a session
Property.check(Node.simulation(Page))
// @ts-expect-error The root offers no such thing
Property.check(TrackGame, { invariant: now => now.read(track => track.nonexistent) })
// @ts-expect-error A message the game does not accept
story.submit(new Boosted())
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
