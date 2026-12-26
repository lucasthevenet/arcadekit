/**
 * The names that places, rooms and branches took over. None has an alias, so each use is a compile error: a line under
 * `@ts-expect-error` that starts to compile fails the type check.
 */
import { Effect } from "effect"
import { Input, Node, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import * as Server from "arcadekit/server"
import { Story } from "arcadekit/testing"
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

// `input` takes the groups and the games of a page.
// @ts-expect-error
void Browser.run(View, element, { actions: [Pad] })
// @ts-expect-error
void Browser.attach(View, element, { actions: [Pad] })
// @ts-expect-error
void Story.run(View, { actions: [Pad] })
