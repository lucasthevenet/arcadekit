/** What the types let a game write about when a button was pressed. */
import { Effect } from "effect"
import { Input, Node, Player, Seat } from "arcadekit"
import { Browser } from "arcadekit/browser"
import type { Story } from "arcadekit/testing"

const Frets = Input.actions("Frets", { Green: Input.button(), Bend: Input.axis() })

const heard = Effect.gen(function*() {
  yield* Node.connect(Input.pressed(Frets.Green), ({ ago }: { readonly ago: number }) => Effect.log(ago))
  yield* Node.connect(Player.anyone.pressed(Frets.Green), ({ by, ago }: { readonly by: Player.Id; readonly ago: number }) => Effect.log(by, ago))
  yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ by, ago }: { readonly by: number; readonly ago: number }) => Effect.log(by, ago))
  // Who does not care hears it as before.
  yield* Node.connect(Input.pressed(Frets.Green), () => Effect.void)
  // @ts-expect-error who asks for one player knows who it is
  yield* Node.connect(Input.pressed(Frets.Green), ({ by }) => Effect.log(by))
  // @ts-expect-error an axis has no press
  yield* Input.pressed(Frets.Bend)
})

// A game may want the moment that the finger lifts, and another one that it goes down.
class Stand extends Node.Service<Stand>()("MomentStand", { make: Effect.succeed({}) }) {}
Browser.node(Stand, h => h.button.on("click", Frets.Green))
Browser.node(Stand, h => h.button.attrs(h.hold(Frets.Green)))

declare const story: Story.Local<unknown>
story.press(0, Frets.Green, 0.25)
story.press(0, Frets.Green)
void heard
