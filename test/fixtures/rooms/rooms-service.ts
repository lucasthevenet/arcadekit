import { Effect, Schema } from "effect"
import { Session } from "arcadekit"
import { SessionAuth } from "arcadekit/rooms"
import type { Transport } from "arcadekit/transport"
import * as Rooms from "./directory.ts"
import { CupGame } from "./rooms.ts"

const Hello = Schema.fromJsonString(Schema.Struct({
  mode: Schema.Literals(["solo", "quick", "private", "invite", "resume"]),
  name: Schema.String, code: Schema.String, credential: Schema.String
}))
export type Request = typeof Hello.Type
export const Welcome = Schema.Struct({
  id: Schema.String, credential: Schema.String, resumeToken: Schema.String, seat: Schema.NullOr(Schema.Int),
  invite: Schema.optionalKey(Schema.String), watch: Schema.optionalKey(Schema.String)
})
export type Welcome = typeof Welcome.Type
const about = {
  id: Schema.String, name: Schema.String, ready: Schema.Boolean, reservedUntil: Schema.NullOr(Schema.Finite)
}
/** What a page needs of a room's view. */
export const Lobby = Schema.Struct({
  id: Schema.String, visibility: Schema.Literals(["public", "private"]), phase: Schema.Literals(["lobby", "playing"]),
  members: Schema.Array(Schema.Union([
    Schema.Struct({ ...about, role: Schema.Literal("player"), seat: Schema.Int }),
    Schema.Struct({ ...about, role: Schema.Literal("spectator") })
  ]))
})
export type Lobby = typeof Lobby.Type
const refused = Schema.Struct({ error: Schema.String })
export const Greeting = Schema.fromJsonString(Schema.Union([refused, Welcome]))
export const Update = Schema.fromJsonString(Schema.Union([refused, Lobby]))
type View = Rooms.View<"Coral" | "Azure">

/** Every peer of the match is hosted at this rate and signs its packets with this. */
export const wire = { signature: "windward-cup", dt: 1 / 30 } as const

export const club = Effect.gen(function*() {
  const guests = yield* SessionAuth.guests()
  const rooms = yield* Rooms.open(at => Session.online(CupGame, at), {
    authenticate: guests.authenticate, teams: ["Coral", "Azure"],
    graceMs: 30_000, inviteMs: 300_000, server: { ...wire, confirmationDelay: 2 }
  })

  function seatOf(state: View, id: string) {
    const mine = state.members.find(member => member.id === id)
    return mine?.role === "player" ? mine.seat : null
  }

  function enter(request: Request) {
    return Effect.gen(function*() {
      const { mode, code } = request
      const credential = mode === "resume" ? request.credential : (yield* guests.issue(request.name)).credential
      const member = yield* (mode === "resume" ? rooms.reconnect(credential, code)
        : mode === "invite" ? rooms.accept(credential, code)
        : mode === "quick" ? rooms.matchmake(credential)
        : rooms.create(credential, { visibility: "private", alone: mode === "solo" }))
      if (mode === "solo") {
        yield* member.setReady(true)
        yield* member.start
      }
      const state = yield* member.read
      const invites = member.id === state.owner ? {
        watch: yield* member.invite({ role: "spectator" }),
        ...(state.phase === "lobby" && { invite: yield* member.invite() })
      } : {}
      // The seat comes from the room, never from the page: it is what the peer may send input as.
      const welcome: Welcome = {
        id: member.id, credential, resumeToken: member.resumeToken, seat: seatOf(state, member.id), ...invites
      }
      return { member, welcome }
    })
  }

  // Use a small request/reply protocol in the lobby, then hand the socket to the match.
  function serve(link: Transport.Connection) {
    return Effect.scoped(Effect.gen(function*() {
      const request = yield* Schema.decodeUnknownEffect(Hello)(yield* link.receive)
      const { member, welcome } = yield* enter(request)
      yield* link.send(JSON.stringify(welcome))
      while (true) {
        const command = yield* link.receive
        if (command === "leave") return yield* member.leave
        if (command === "ready") yield* member.setReady(true)
        else if (command === "wait") yield* member.setReady(false)
        else if (command !== "poll") return yield* member.leave
        let state = yield* member.read
        if (state.owner === member.id && state.canStart) {
          yield* member.start
          state = yield* member.read
        }
        yield* link.send(JSON.stringify(state))
        if (state.phase === "playing") return yield* member.serve(link)
      }
    })).pipe(
      Effect.catch(error => error._tag === "RoomFailure" || error._tag === "AuthenticationFailed"
        ? Effect.ignore(link.send(JSON.stringify({ error: error.reason })))
        : Effect.void),
      Effect.ensuring(link.close)
    )
  }
  return { serve, rooms }
})
