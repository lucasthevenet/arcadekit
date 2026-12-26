import * as Clock from "effect/Clock"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import type { SessionAuth } from "arcadekit/rooms"
import { views } from "./views.ts"

import { Failure, type Directory, type Invitation, type Member, type Options, type Role, type View } from "./directory-model.ts"

export * from "./directory-model.ts"

function capacity(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Expected a positive capacity")
  return n
}

function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("")
}

function reject(reason: Failure["reason"]): never {
  throw new Failure({ reason })
}

function label(text: string) {
  if (typeof text !== "string" || !text.trim() || text.length > 64) reject("invalid")
  return text
}

/**
 * The same link, with a signal that fires the moment either direction fails. The host drops a peer whose link broke
 * and keeps serving the match, so this is how a room hears that one membership needs reserving.
 */
function watched(connection: Transport.Connection, broke: Deferred.Deferred<void>): Transport.Connection {
  const fell = Effect.sync(() => Deferred.doneUnsafe(broke, Effect.void))
  return Object.freeze({
    receive: Effect.tapError(connection.receive, () => fell),
    send: (packet: string) => Effect.tapError(connection.send(packet), () => fell),
    close: connection.close
  })
}

/**
 * A scoped, in-process directory. Authentication runs before taking the admission lock.
 *
 * Each room is its own session: the room's id names the match, a seat is one member of that match, and the
 * directory holds every seat for as long as the room lives, so a skipper who drops reconnects to the same member.
 * `match` declares the session of one room. That is where a game passes its props.
 */
export function open<const T extends string, Proof, A, AuthR, E = never, HR = never>(
  match: (options: { readonly room: string; readonly seats: number }) => Session.Child,
  options: Options<T, Proof, A, AuthR, E, HR>
): Effect.Effect<Directory<Proof, T, A, E>, never, Scope.Scope | AuthR | HR> {
  return Effect.gen(function*() {
    const limit = capacity(options.maxRooms ?? 128)
    const spectators = options.maxSpectators ?? 8
    if (spectators !== 0) capacity(spectators)
    const inviteLimit = capacity(options.maxInvites ?? 32)
    const ttl = capacity(options.inviteMs ?? 60_000)
    const grace = capacity(options.graceMs ?? 30_000)
    const teams = [...options.teams]
    if (teams.length === 0) throw new TypeError("Assign every seat of the match to a named team")
    const slots = new Map<T, number[]>()
    for (const [seat, team] of teams.entries()) {
      if (typeof team !== "string" || !team.trim()) {
        throw new TypeError("Assign every seat of the match to a named team")
      }
      const group = slots.get(team) ?? []
      group.push(seat)
      slots.set(team, group)
    }

    type RoleOf = Role<T>
    type Lease = {
      stop: Deferred.Deferred<void>
      views: ReturnType<typeof views<View<T>>>
    }
    type Person = {
      account: string
      id: string
      name: string
      room: Room
      assignment: RoleOf
      ready: boolean
      until: number | null
      token: string
      lease?: Lease
      serving?: Deferred.Deferred<void>
    }
    type Room = {
      id: string
      pool: string
      visibility: "public" | "private"
      alone: boolean
      owner: string
      members: Set<Person>
      invites: Map<string, { request: Invitation<T>; expires: number }>
      seats?: Map<number, SessionHost.Seat>
      launching?: boolean
      host?: SessionHost.Host<E, HR>
      end: Deferred.Deferred<void, E | Transport.Failure | Session.TickFailed>
    }

    const scope = yield* Effect.scope
    const context = yield* Effect.context<AuthR | HR>()
    const clock = yield* Clock.Clock
    const now = () => clock.currentTimeMillisUnsafe()
    const gate = Semaphore.makeUnsafe(1)
    const rooms = new Map<string, Room>()
    const accounts = new Map<string, Person>()
    let closed = false
    let deadline = Infinity
    let earlier = Deferred.makeUnsafe<void>()

    function canStart(room: Room) {
      if (room.host) return false
      const players = Array.from(room.members).filter(p => p.assignment.role === "player")
      return players.length >= (room.alone ? 1 : teams.length) && players.every(p => p.ready && p.lease)
    }

    function view(room: Room): View<T> {
      return Object.freeze({
        id: room.id, pool: room.pool, visibility: room.visibility, owner: room.owner,
        phase: room.host ? "playing" : "lobby", canStart: canStart(room),
        members: Object.freeze(Array.from(room.members, p => Object.freeze({
          id: p.id, name: p.name, ...p.assignment, ready: p.ready, reservedUntil: p.until
        })))
      })
    }

    function publish(room: Room) {
      const state = view(room)
      for (const p of room.members) p.lease?.views.publish(state)
    }

    function detach(p: Person) {
      if (p.lease) {
        Deferred.doneUnsafe(p.lease.stop, Effect.void)
        p.lease.views.close()
        delete p.lease
      }
    }

    function retire(room: Room, result: Effect.Effect<void, E | Transport.Failure | Session.TickFailed> = Effect.void) {
      if (!rooms.delete(room.id)) return
      for (const p of room.members) {
        detach(p)
        accounts.delete(p.account)
      }
      room.members.clear()
      room.invites.clear()
      Deferred.doneUnsafe(room.end, result)
    }

    function remove(p: Person) {
      const room = p.room
      if (room.host && p.assignment.role === "player") return retire(room)
      detach(p)
      accounts.delete(p.account)
      room.members.delete(p)
      if (room.owner === p.id) {
        const players = Array.from(room.members).filter(member => member.assignment.role === "player")
        const next = players.find(member => member.lease) ?? players[0]
        if (!next) return retire(room)
        room.owner = next.id
        room.invites.clear()
      }
      publish(room)
    }

    // Share one sleeper across the directory. Normal reads need no roster scans.
    function schedule(at: number) {
      if (at >= deadline) return
      deadline = at
      Deferred.doneUnsafe(earlier, Effect.void)
    }

    function expire() {
      const time = now()
      if (time < deadline) return
      deadline = Infinity
      for (const room of rooms.values()) {
        for (const p of room.members) {
          if (p.until === null) continue
          if (p.until <= time) remove(p)
          else deadline = Math.min(deadline, p.until)
        }
        for (const [code, invite] of room.invites) {
          if (invite.expires <= time) room.invites.delete(code)
          else deadline = Math.min(deadline, invite.expires)
        }
      }
    }

    function check<B>(action: () => B) {
      return Effect.try({
        try: () => {
          if (closed) reject("closed")
          expire()
          return action()
        },
        catch: error => {
          if (error instanceof Failure) return error
          throw error
        }
      })
    }

    const modify = <B>(action: () => B) => gate.withPermit(check(action))
    yield* Effect.addFinalizer(() => gate.withPermit(Effect.sync(() => {
      closed = true
      for (const room of rooms.values()) retire(room)
    })))
    yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
      const wait = yield* gate.withPermit(Effect.sync(() => {
        expire()
        earlier = Deferred.makeUnsafe()
        const wake = Deferred.await(earlier)
        return deadline === Infinity ? wake : Effect.raceFirst(wake, Effect.sleep(Math.max(1, deadline - now())))
      }))
      yield* wait
    })))

    // Fill the least occupied team by proportion. Seat order breaks ties.
    function vacant(room: Room, team?: T): number | undefined {
      if (team !== undefined && !slots.has(team)) reject("invalid")
      const used = new Set<number>()
      for (const p of room.members) if (p.assignment.role === "player") used.add(p.assignment.seat)
      let best: number | undefined, ratio = 1
      for (const [name, group] of slots) {
        if (team !== undefined && team !== name) continue
        const free = group.filter(seat => !used.has(seat))
        const taken = 1 - free.length / group.length
        if (taken < ratio) {
          best = free[0]
          ratio = taken
        }
      }
      return best
    }

    function role(room: Room, request: Invitation<T>): RoleOf {
      if (request.role === "spectator") {
        const count = Array.from(room.members).filter(p => p.assignment.role === "spectator").length
        if (count >= spectators) reject("full")
        return { role: "spectator" }
      }
      if (room.host || room.launching) reject("started")
      const seat = vacant(room, request.team) ?? reject("full")
      return { role: "player", seat, team: teams[seat]! }
    }

    // Only the directory owns the match scope. Losing the connection that started it
    // must leave the clock and the seats alive during the reconnect window.
    function launch(room: Room) {
      return Effect.gen(function*() {
        const lifetime = yield* Scope.fork(scope)
        const { host, seats } = yield* Effect.gen(function*() {
          // The room's id names the match, which is what every peer builds its wire from.
          const host = yield* SessionHost.host(
            match({ room: room.id, seats: teams.length }),
            { ...options.server, match: room.id, maxPlayers: teams.length }
          )
          // Every member of the match is held here for as long as the room lives, so a dropped peer finds its seat.
          const seats = yield* Effect.forEach(
            teams.map((_, seat) => seat),
            seat => Effect.orDie(host.admit({ player: String(seat) }))
          )
          return { host, seats }
        }).pipe(Scope.provide(lifetime), Effect.provideContext(context),
          Effect.onError(cause => Scope.close(lifetime, Exit.failCause(cause))))
        yield* modify(() => {
          if (rooms.get(room.id) !== room) reject("closed")
          if (!canStart(room)) reject("notReady")
          room.seats = new Map(seats.map((seat, at) => [at, seat]))
          room.host = host
          publish(room)
        }).pipe(Effect.onError(cause => Scope.close(lifetime, Exit.failCause(cause))))
        // `pace` is the match clock and its failure channel at once: it returns only by failing.
        yield* Effect.raceFirst(SessionHost.pace(host, options.server), Deferred.await(room.end)).pipe(
          Effect.provideContext(context),
          Effect.onExit(exit => gate.withPermit(Effect.sync(() => {
            retire(room, Exit.isFailure(exit) ? Effect.failCause(exit.cause) : Effect.void)
          }))),
          Effect.ensuring(Scope.close(lifetime, Exit.void)),
          Effect.forkIn(scope, { startImmediately: true })
        )
      })
    }

    function attach(p: Person): Member<T, E> {
      const { room } = p
      const lease: Lease = {
        views: views(() => view(room)),
        stop: Deferred.makeUnsafe()
      }
      p.lease = lease
      p.until = null
      p.token = randomId()
      publish(room)

      function active() {
        if (p.lease !== lease) reject("stale")
      }
      function owner() {
        active()
        if (p.id !== room.owner) reject("forbidden")
      }
      function player() {
        active()
        if (p.assignment.role !== "player") reject("forbidden")
        if (room.host || room.launching) reject("started")
        return p.assignment
      }
      function reserve() {
        if (p.lease !== lease) return
        detach(p)
        p.ready = false
        p.until = now() + grace
        schedule(p.until)
        publish(room)
      }
      function exit(leave: boolean) {
        return Effect.uninterruptible(Effect.gen(function*() {
          const serving = yield* gate.withPermit(Effect.sync(() => {
            if (p.lease !== lease) return
            if (leave) remove(p)
            else reserve()
            return p.serving
          }))
          if (serving) yield* Deferred.await(serving)
        }))
      }

      function serve(connection: Transport.Connection) {
        return Effect.acquireUseRelease(
          modify(() => {
            active()
            if (!room.host) reject("notPlaying")
            if (p.serving) reject("busy")
            p.serving = Deferred.makeUnsafe()
            return { host: room.host, role: p.assignment, done: p.serving }
          }).pipe(Effect.onError(() => connection.close)),
          ({ host, role }) =>
            // The host attaches the link and returns, so this membership runs until the link breaks or the lease ends.
            Effect.scoped(Effect.gen(function*() {
              const broke = Deferred.makeUnsafe<void>()
              const link = watched(connection, broke)
              yield* role.role === "spectator" ? host.serve(null, link) : room.seats!.get(role.seat)!.serve(link)
              yield* Effect.raceFirst(Deferred.await(lease.stop), Deferred.await(broke))
            })),
          ({ done }) => connection.close.pipe(Effect.ensuring(gate.withPermit(Effect.sync(() => {
            delete p.serving
            reserve()
            Deferred.doneUnsafe(done, Effect.void)
          }))))
        )
      }

      return {
        id: p.id, room: room.id, resumeToken: p.token,
        read: modify(() => {
          active()
          return view(room)
        }),
        changes: lease.views.changes,
        setTeam: team => modify(() => {
          if (player().team === team) return
          p.assignment = role(room, { team })
          p.ready = false
          publish(room)
        }),
        setReady: ready => modify(() => {
          player()
          if (typeof ready !== "boolean") reject("invalid")
          p.ready = ready
          publish(room)
        }),
        invite: (request = {}) => modify(() => {
          owner()
          if (room.invites.size >= inviteLimit) reject("capacity")
          if (request.role !== "spectator") {
            if (room.host || room.launching) reject("started")
            if (request.team !== undefined && !slots.has(request.team)) reject("invalid")
          }
          const code = room.id + "." + randomId()
          const expires = now() + ttl
          room.invites.set(code, { request: { ...request }, expires })
          schedule(expires)
          return code
        }),
        revoke: code => modify(() => {
          owner()
          return room.invites.delete(code)
        }),
        // Mark just this room as starting. Acquiring a server may suspend.
        start: Effect.acquireUseRelease(
          modify(() => {
            owner()
            if (room.host || room.launching) reject("started")
            if (!canStart(room)) reject("notReady")
            room.launching = true
          }),
          () => launch(room),
          () => gate.withPermit(Effect.sync(() => { delete room.launching }))
        ),
        serve, disconnect: exit(false), leave: exit(true), awaitEnd: Deferred.await(room.end)
      }
    }

    function admit(identity: SessionAuth.Identity, room: Room, request: Invitation<T>) {
      const assignment = role(room, request)
      const person: Person = {
        account: identity.id, name: identity.name, id: randomId(), assignment,
        ready: false, until: null, room, token: ""
      }
      if (!room.members.size) room.owner = person.id
      room.members.add(person)
      accounts.set(person.account, person)
      return attach(person)
    }

    function create(identity: SessionAuth.Identity, pool: string, team: T | undefined, visibility: Room["visibility"], alone = false) {
      if (visibility !== "public" && visibility !== "private") reject("invalid")
      if (rooms.size >= limit) reject("capacity")
      const room: Room = {
        id: randomId(), pool: label(pool), visibility, alone, owner: "", members: new Set(),
        invites: new Map(), end: Deferred.makeUnsafe()
      }
      const member = admit(identity, room, team === undefined ? {} : { team })
      rooms.set(room.id, room)
      return member
    }

    function enter(proof: Proof, take: (identity: SessionAuth.Identity) => Member<T, E>, resume = false) {
      return Effect.flatMap(options.authenticate(proof).pipe(Effect.provideContext(context)), identity =>
        Effect.acquireRelease(modify(() => {
          if (typeof identity.id !== "string" || !identity.id.trim()) reject("invalid")
          label(identity.name)
          if (!resume && accounts.has(identity.id)) reject("occupied")
          return take(identity)
        }), member => member.disconnect))
    }

    function find(id: string) {
      const room = rooms.get(id)
      if (room?.visibility !== "public") reject("missing")
      return room
    }

    const directory: Directory<Proof, T, A, E> = {
      list: modify(() => Object.freeze(Array.from(rooms.values()).flatMap(room =>
        room.visibility === "private" ? [] : [Object.freeze({
          id: room.id, pool: room.pool, phase: room.host ? "playing" as const : "lobby" as const,
          occupied: Array.from(room.members).filter(p => p.assignment.role === "player").length,
          capacity: teams.length
        })]))),
      create: (proof, { pool = "default", team, visibility = "public", alone = false } = {}) =>
        enter(proof, identity => create(identity, pool, team, visibility, alone)),
      matchmake: (proof, { pool = "default", team } = {}) => enter(proof, identity => {
        for (const room of rooms.values()) {
          if (room.visibility === "public" && room.pool === pool && !room.host && !room.launching && vacant(room, team) !== undefined) {
            return admit(identity, room, team === undefined ? {} : { team })
          }
        }
        return create(identity, pool, team, "public")
      }),
      join: (proof, id, team) => enter(proof, identity =>
        admit(identity, find(id), team === undefined ? {} : { team })),
      spectate: (proof, id) => enter(proof, identity => admit(identity, find(id), { role: "spectator" })),
      accept: (proof, code) => enter(proof, identity => {
        const room = rooms.get(code.split(".", 1)[0]!) ?? reject("invitation")
        const invite = room.invites.get(code) ?? reject("invitation")
        const member = admit(identity, room, invite.request)
        room.invites.delete(code)
        return member
      }),
      reconnect: (proof, token) => enter(proof, identity => {
        const p = accounts.get(identity.id)
        if (!p || p.token !== token) reject("resume")
        if (p.lease || p.serving) reject("busy")
        return attach(p)
      }, true),
      close: id => modify(() => retire(rooms.get(id) ?? reject("missing")))
    }
    return directory
  })
}
