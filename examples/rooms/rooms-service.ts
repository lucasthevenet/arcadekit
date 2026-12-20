import { Effect, Exit, FiberSet, Schema, Scope } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { SessionAuth } from "arcadekit/rooms"
import * as Rooms from "./directory.ts"
import { Transport } from "arcadekit/transport"
import { Cup, countdown, type Boat } from "./rooms.ts"

const Hello = Schema.fromJsonString(Schema.Struct({
  mode: Schema.Literals(["solo", "quick", "private", "invite", "resume"]),
  name: Schema.String, code: Schema.String, credential: Schema.String
}))
export type Request = typeof Hello.Type
export type Welcome = {
  readonly id: string
  readonly credential: string
  readonly resumeToken: string
  readonly invite?: string
  readonly watch?: string
}
export type Lobby = Rooms.View<Boat, "Coral" | "Azure">
type Member = Rooms.Member<Boat, "Coral" | "Azure", never>

// The pacer has an ordinary membership and submits controls over the same protocol.
function pacer(member: Member) {
  return Effect.scoped(Effect.gen(function*() {
    const [boat, server] = yield* Transport.pair()
    yield* Effect.forkScoped(member.serve(server))
    const client = yield* Multiplayer.client(Cup, "blue", yield* boat.receive)
    while (true) {
      const tick = yield* client.read(s => s.predicted.tick + 1)
      const step = yield* client.step({ trim: tick >= countdown && tick % 38 === 0 })
      yield* boat.send(step.packet)
      yield* client.receive(yield* boat.receive)
    }
  }))
}

export const club = Effect.gen(function*() {
  const guests = yield* SessionAuth.guests()
  const rooms = yield* Rooms.open(Cup, {}, {
    authenticate: guests.authenticate, teams: { red: "Coral", blue: "Azure" },
    graceMs: 30_000, inviteMs: 300_000, server: { confirmationDelay: 2 }
  })
  const owner = yield* Effect.scope
  const run = yield* FiberSet.makeRuntime()

  function solo(captain: Member) {
    return Effect.gen(function*() {
      const lifetime = yield* Scope.fork(owner)
      const bot = yield* Effect.gen(function*() {
        const guest = yield* guests.issue("Skipper")
        const member = yield* rooms.accept(guest.credential, yield* captain.invite({ team: "Azure" }))
        yield* member.setReady(true)
        yield* captain.setReady(true)
        yield* captain.start
        return member
      }).pipe(Scope.provide(lifetime), Effect.onError(cause => Scope.close(lifetime, Exit.failCause(cause))))
      run(pacer(bot).pipe(Effect.ensuring(Scope.close(lifetime, Exit.void))))
    })
  }

  function enter(request: Request) {
    return Effect.gen(function*() {
      const { mode, code } = request
      const credential = mode === "resume" ? request.credential : (yield* guests.issue(request.name)).credential
      const member = yield* (mode === "resume" ? rooms.reconnect(credential, code)
        : mode === "invite" ? rooms.accept(credential, code)
        : mode === "quick" ? rooms.matchmake(credential)
        : rooms.create(credential, { visibility: "private" }))
      if (mode === "solo") yield* solo(member)
      const state = yield* member.read
      const invites = member.id === state.owner ? {
        watch: yield* member.invite({ role: "spectator" }),
        ...(state.phase === "lobby" && { invite: yield* member.invite() })
      } : {}
      const welcome: Welcome = { id: member.id, credential, resumeToken: member.resumeToken, ...invites }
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
