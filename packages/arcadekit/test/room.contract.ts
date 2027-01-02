/**
 * What the types of `Room` refuse. Every case is a compile error, so checking the types is the test: a line under
 * `@ts-expect-error` that starts to compile fails it.
 */
import { Effect, Layer, Schema, type Scope } from "effect"
import { Input, Message, Node, type Policy, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"

const Pad = Input.actions("Pad", { Go: Input.button() })
class Whistle extends Message.authority("Whistle", { by: Schema.String }) {}
class Other extends Message.authority("Other") {}
class Track extends Node.Service<Track>()("Track", {
  props: Schema.Struct({ laps: Schema.Int }),
  make: Effect.fn(function*({ laps }: { readonly laps: number }) {
    return { laps }
  })
}) {}
const Race = Node.simulation(Track, { input: [Pad], accepts: [Whistle] })
class Board extends Node.Service<Board>()("Board", { make: Effect.succeed({ size: 8 }) }) {}
const Chess = Node.simulation(Board)
class Lost extends Node.Service<Lost>()("Lost", { make: Effect.map(Track, ({ laps }) => ({ laps })) }) {}
const LostGame = Node.simulation(Lost)

class Course extends Node.Contract<Course>()("Course", { laps: Schema.Int }) {}
const View = Replica.define({ name: "View", version: 1, input: Pad, nodes: [Course] })
const raced = View.project(Race, [Replica.implement(Course, Track, ({ laps }) => ({ laps }))])

interface Unavailable { readonly _tag: "Unavailable" }
interface Scores { readonly scores: unique symbol }
declare const ranking: Policy.Authority<Unavailable, Scores>
declare const connection: Transport.Connection
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A

export const opened = Effect.gen(function*() {
  const room = yield* Room.open(Race, { name: "harbor", props: { laps: 3 }, fill: 2, grace: 30, shows: raced, policies: [ranking] })
  const caller = yield* Room.greet(connection)
  yield* room.admit(caller)
  yield* room.admit(caller, { key: "ada", players: 2, wait: true })
  yield* room.tell(new Whistle({ by: "keeper" }))
  const laps: number = yield* room.read(track => track.laps)

  // @ts-expect-error the game does not accept this message
  yield* room.tell(new Other())
  // @ts-expect-error a key is text, such as the id of an account
  yield* room.admit(caller, { key: 7 })
  // @ts-expect-error what a client says is JSON of any form until it is decoded
  const token: string = caller.pass.token
  // @ts-expect-error a reason is one that a page can tell its player
  yield* caller.refuse("because")
  return { room, laps, token }
})
type Opened = Effect.Success<typeof opened>["room"]
export type Checks = [
  // A policy that needs something, or that can fail, does so where the room runs and not where it opens.
  Check<Equal<Effect.Services<Opened["advance"]>, Scores>>,
  Check<Unavailable extends Effect.Error<Opened["advance"]> ? true : false>,
  Check<Equal<Effect.Error<ReturnType<Opened["admit"]>>, Session.Refused>>
]

// @ts-expect-error the game needs its props
void Room.open(Race, { name: "harbor" })
// @ts-expect-error callers ask for a room by its name
void Room.open(Chess, {})
// @ts-expect-error the projection is of another game
void Room.open(Chess, { name: "board", shows: raced })
// @ts-expect-error `Lost` is a part of a track, so it is no game by itself
void Room.open(LostGame, { name: "lost" })
// @ts-expect-error the rate is that of the game
void Room.open(Chess, { name: "board", rate: 30 })
// @ts-expect-error a room lives in a scope
Effect.runFork(Room.open(Chess, { name: "board" }))
declare const running: Effect.Effect<Room.Room, never, Scope.Scope>
Effect.runFork(Effect.scoped(Effect.asVoid(running)))

void Layer.succeed(Session.Transport, { connect: () => Effect.succeed(connection) })
// @ts-expect-error a way to a room gives its link and nothing about it
void Layer.succeed(Session.Transport, { connect: () => Effect.succeed({ connection, member: "0" }) })
