/**
 * The names that places, rooms and branches took over. None has an alias, so each use is a compile error: a line under
 * `@ts-expect-error` that starts to compile fails the type check.
 */
import { Effect } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import * as Server from "arcadekit/server"
import { Property, Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

declare const element: Element
const Pad = Input.actions("Pad", { Go: Input.button([Input.key("Space")]) })
class Root extends Node.Service<Root>()("Root", { make: Effect.succeed({}) }) {}
const Game = Node.simulation(Root, { input: [Pad] }), View = Browser.node(Root, h => h.p("root"))

// Where a match runs is `at` of `Session.add`.
// @ts-expect-error `Session.here`, or the game itself in `Session.run`
void Session.local
// @ts-expect-error `Session.room`
void Session.online
// @ts-expect-error `Session.watch`
void Session.replica

// A room is the only way to run a match for several machines.
// @ts-expect-error `Room`
void Server.SessionHost
// @ts-expect-error the library writes the first messages, so a transport gives the link and nothing else
void Session.Transport.of({ join: () => Effect.map(Transport.pair(), ([connection]) => ({ connection, member: "0" })) })
// @ts-expect-error `version` of the game says which rules these are
void Server.Room.open(Game, { name: "harbor", signature: "race/1" })

// Who plays is a matter of `Player`, and of `Seat` on a page.
// @ts-expect-error `Player.all`
void Node.players
// @ts-expect-error `Player.joined`
void Node.joined
// @ts-expect-error `Player.left`
void Node.left

// The controls belong to a branch, or to whom `Player.of` and `Seat.of` name.
// @ts-expect-error `Input.read`
void Node.input
// @ts-expect-error `Input.pressed`
void Node.pressed
// @ts-expect-error `Input.press`
void Node.press
// @ts-expect-error `Input.capture`
void Node.capture
// @ts-expect-error `Input.bindings`
void Input.Bindings
declare const keys: Input.Bindings
const Stick = Input.actions("Stick", { Turn: Input.axis([Input.keys("KeyA", "KeyD")]) })
// @ts-expect-error `reset()`, or `reset(action)` for one
void Browser.node(Root, h => h.button.on("click", keys.reset))
// @ts-expect-error one of its `slots`
void keys.listen(Stick.Turn)

// One name for a click on the game, and another for a press from the page.
// @ts-expect-error `Input.click`
void Input.button([Input.press()])
// @ts-expect-error a source has no press
void Input.press({ device: "mouse" })
// @ts-expect-error `Input.click("Right")`
void Input.click({ button: 2 })
// What a frame holds is in its `actions`.
// @ts-expect-error
void Input.read(Input.neutral, Pad.Go)
// @ts-expect-error
void Input.pressed(Input.neutral, Pad.Go)

// What a player does with data is a `Message.player`.
// @ts-expect-error `Message.player`
void Input.choice
// @ts-expect-error the message itself is the type of its data
export type Data = Input.DataOf<typeof Pad.Go>
// @ts-expect-error `accepts` of a game, and `input` has axes and buttons only
export type Choices = Input.Choices<typeof Pad>
// @ts-expect-error `Input.Act`, or `Input.Pressable` for a button
export type Chosen = Input.Chosen
// @ts-expect-error `Input.Action`
export type Declared = Input.Declared<"Pad.Go", Input.Button>
// @ts-expect-error `maxMessages`
Property.turns(Game, { maxChoices: 1 })
// @ts-expect-error `message`
Property.turns(Game, { choice: undefined as never })
// @ts-expect-error `told`
const turn: Property.Turn = { chosen: [] }
void turn

// `input` takes the groups and the games of a page.
// @ts-expect-error
void Browser.run(View, element, { actions: [Pad] })
// @ts-expect-error
void Browser.attach(View, element, { actions: [Pad] })
// @ts-expect-error
void Story.run(View, { actions: [Pad] })
