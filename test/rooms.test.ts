import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Effect, Exit, Fiber, Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Input, Message, Node, Policy, Session } from "arcadekit"
import { SessionAuth } from "arcadekit/rooms"
import * as Rooms from "./fixtures/rooms/directory.ts"
import { Room, SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CupGame, Pad } from "./fixtures/rooms/rooms.ts"
import { greeting } from "./fixtures/greeting.ts"
import { RaceGame } from "./fixtures/harbor/index.ts"

/** How the hosts of these tests that no directory opened sign their packets. */
const wire = { signature: "cup/test", dt: 1 / 30 } as const
/** A machine that joins the match of a member over a link of its own. It watches when it has no seat that plays. */
const aboard = (member: { readonly room: string; readonly serve: (link: Transport.Connection) => Effect.Effect<void, unknown> }, playing = true) =>
  Effect.gen(function*() {
    const [mine, theirs] = yield* Transport.pair()
    yield* mine.send(greeting(CupGame, member.room, { seats: playing ? [0] : [] }))
    yield* Effect.forkScoped(member.serve(theirs))
    return { link: mine, client: yield* SessionHost.join(CupGame, mine, { match: member.room }) }
  })
const setup = Effect.gen(function*() {
  const guests = yield* SessionAuth.guests()
  const names = ["Alba", "Bea", "Casey", "Drew"] as const
  const [a, b, c, d] = yield* Effect.forEach(names, name => Effect.map(guests.issue(name), ticket => ticket.credential))
  const rooms = yield* Rooms.open(plan => Room.open(CupGame, plan), {
    teams: ["sun", "sea"], authenticate: guests.authenticate, maxRooms: 3, maxSpectators: 1,
    maxInvites: 2, inviteMs: 200, graceMs: 500
  })
  return { guests, rooms, a: a!, b: b!, c: c!, d: d! }
})

it.effect("guest credentials expire, revoke and respect capacity and scope", () =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const auth = yield* SessionAuth.guests({ ttlMs: 100, capacity: 1 }).pipe(Scope.provide(scope))
    assert.equal((yield* Effect.flip(auth.issue(" "))).reason, "invalid")
    const first = yield* auth.issue("  Guest ")
    const identity = yield* auth.authenticate(first.credential)
    assert.equal(identity.name, "Guest")
    assert.ok(Object.isFrozen(identity))
    assert.equal((yield* Effect.flip(auth.issue("Next"))).reason, "capacity")
    yield* TestClock.adjust(100)
    assert.equal((yield* Effect.flip(auth.authenticate(first.credential))).reason, "invalid")
    const next = yield* auth.issue("Guest")
    assert.notEqual((yield* auth.authenticate(next.credential)).id, identity.id)
    assert.ok(yield* auth.revoke(next.credential))
    assert.equal((yield* Effect.flip(auth.authenticate(next.credential))).reason, "invalid")
    yield* Scope.close(scope, Exit.void)
    assert.equal((yield* Effect.flip(auth.issue("Guest"))).reason, "closed")
  }), 5000)

it.effect("private rooms hide credentials and membership, bind team invitations and consume them once", () =>
  Effect.gen(function*() {
    const { rooms, guests, a, b, c, d } = yield* setup
    assert.ok((yield* Effect.flip(rooms.create("bad"))) instanceof SessionAuth.Failure)
    const owner = yield* rooms.create(a, { visibility: "private" })
    const code = yield* owner.invite({ team: "sea" })
    const watch = yield* owner.invite({ role: "spectator" })
    assert.equal((yield* Effect.flip(owner.invite())).reason, "capacity")
    assert.deepEqual(yield* rooms.list, [])
    assert.equal((yield* Effect.flip(rooms.join(b, owner.room))).reason, "missing")
    assert.equal((yield* Effect.flip(rooms.spectate(c, owner.room))).reason, "missing")
    const other = yield* rooms.accept(b, code)
    assert.equal((yield* Effect.flip(rooms.accept(d, code))).reason, "invitation")
    assert.equal((yield* Effect.flip(other.invite())).reason, "forbidden")
    const viewer = yield* rooms.accept(c, watch)
    const view = yield* viewer.read
    assert.deepEqual(view.members.map(p => p.role === "player" ? p.team : "viewer"), ["sun", "sea", "viewer"])
    // A seat is a member of the match, by its place in the roster, and that is what a page may send input as.
    assert.deepEqual(view.members.map(p => p.role === "player" ? p.seat : null), [0, 1, null])
    assert.ok(Object.isFrozen(view.members))
    for (const secret of [a, owner.resumeToken, other.resumeToken, code, watch, (yield* guests.authenticate(a)).id]) {
      assert.ok(!JSON.stringify(view).includes(secret))
    }
    assert.equal((yield* Effect.flip(viewer.setTeam("sea"))).reason, "forbidden")
    assert.equal((yield* Effect.flip(viewer.setReady(true))).reason, "forbidden")
    assert.equal((yield* Effect.flip(rooms.matchmake(a))).reason, "occupied")
    const revoked = yield* owner.invite()
    assert.ok(yield* owner.revoke(revoked))
    assert.equal((yield* Effect.flip(rooms.accept(d, revoked))).reason, "invitation")
    const expires = yield* owner.invite()
    yield* TestClock.adjust(200)
    assert.equal((yield* Effect.flip(rooms.accept(d, expires))).reason, "invitation")
  }), 5000)

it.effect("matchmaking selects the oldest compatible pool and respects team limits and readiness", () =>
  Effect.gen(function*() {
    const { rooms, a, b, c, d } = yield* setup
    const first = yield* rooms.matchmake(a, { team: "sun", pool: "ranked" })
    const next = yield* rooms.matchmake(b, { team: "sun", pool: "ranked" })
    const third = yield* rooms.matchmake(c)
    assert.notEqual(first.room, next.room)
    assert.notEqual(first.room, third.room)
    assert.equal((yield* Effect.flip(rooms.create(d))).reason, "capacity")
    yield* first.setReady(true)
    yield* first.setTeam("sea")
    assert.equal((yield* first.read).members[0]!.ready, false)
    const joined = yield* rooms.matchmake(d, { pool: "ranked" })
    assert.equal(joined.room, first.room)
    assert.equal((yield* Effect.flip(joined.setTeam("sea"))).reason, "full")
    assert.equal((yield* Effect.flip(joined.start))._tag, "RoomFailure")
    assert.equal((yield* Effect.flip(first.start))._tag, "RoomFailure")
    yield* first.setReady(true)
    yield* joined.setReady(true)
    assert.ok((yield* joined.read).canStart)
    yield* first.start
    assert.equal((yield* joined.read).phase, "playing")
    assert.equal((yield* Effect.flip(joined.setReady(false))).reason, "started")
    yield* joined.leave
    yield* first.awaitEnd
    assert.equal((yield* Effect.flip(first.read)).reason, "stale")
    assert.equal((yield* rooms.list).length, 2)
  }), 5000)

it.effect("concurrent claims admit one player, and failed admission preserves an unused invitation", () =>
  Effect.gen(function*() {
    const { rooms, a, b, c, d } = yield* setup
    const owner = yield* rooms.create(a)
    const code = yield* owner.invite({ team: "sun" })
    assert.equal((yield* Effect.flip(rooms.accept(d, code))).reason, "full")
    yield* owner.setTeam("sea")
    const [x, y] = yield* Effect.all([Effect.exit(rooms.accept(b, code)), Effect.exit(rooms.accept(c, code))],
      { concurrency: "unbounded" })
    assert.notEqual(Exit.isSuccess(x), Exit.isSuccess(y))
    assert.equal((yield* owner.read).members.length, 2)
    assert.equal((yield* Effect.flip(rooms.join(d, owner.room))).reason, "full")
  }), 5000)

it.effect("reconnect is account-bound, rotates secrets and fences stale handles and finalizers", () =>
  Effect.gen(function*() {
    const { rooms, a, b, c } = yield* setup
    const original = yield* Scope.make()
    const owner = yield* rooms.create(a).pipe(Scope.provide(original))
    const guest = yield* rooms.join(b, owner.room)
    const changes = yield* Effect.forkScoped(Stream.runCollect(owner.changes), { startImmediately: true })
    const old = yield* owner.invite()
    yield* owner.setReady(true)
    assert.equal((yield* Effect.flip(rooms.reconnect(a, owner.resumeToken))).reason, "busy")
    yield* owner.disconnect
    assert.ok((yield* Fiber.join(changes)).length)
    assert.equal((yield* guest.read).members[0]!.reservedUntil, 500)
    assert.equal((yield* Effect.flip(rooms.reconnect(c, owner.resumeToken))).reason, "resume")
    assert.equal((yield* Effect.flip(rooms.reconnect(a, "invalid"))).reason, "resume")
    assert.equal((yield* Effect.flip(rooms.join(c, owner.room))).reason, "full")
    yield* TestClock.adjust(499)
    const fresh = yield* rooms.reconnect(a, owner.resumeToken)
    assert.equal((yield* Effect.flip(rooms.reconnect(a, owner.resumeToken))).reason, "resume")
    assert.equal(fresh.id, owner.id)
    assert.notEqual(fresh.resumeToken, owner.resumeToken)
    assert.equal((yield* Effect.flip(owner.setReady(true))).reason, "stale")
    yield* Scope.close(original, Exit.void)
    assert.equal((yield* fresh.read).members[0]!.reservedUntil, null)
    yield* fresh.disconnect
    assert.equal((yield* Effect.flip(rooms.reconnect(a, owner.resumeToken))).reason, "resume")
    yield* TestClock.adjust(500)
    assert.equal((yield* Effect.flip(rooms.reconnect(a, fresh.resumeToken))).reason, "resume")
    assert.equal((yield* guest.read).owner, guest.id)
    assert.equal((yield* Effect.flip(rooms.accept(c, old))).reason, "invitation")
    yield* guest.leave
    assert.deepEqual(yield* rooms.list, [])
  }), 5000)

it.live("a spectator receives the committed timeline and the input it injects is ignored", () =>
  Effect.scoped(Effect.gen(function*() {
    const match = "spectate"
    const host = yield* SessionHost.host(Session.online(CupGame, { room: match, seats: 1 }), { ...wire, match })
    const seat = yield* host.admit({ player: "0" })
    const [mine, theirs] = yield* Transport.pair()
    yield* seat.serve(theirs)
    const client = yield* SessionHost.join(CupGame, mine, { ...wire, match, player: seat.player })
    // A spectator has no member of its own, so it never submits a frame.
    const [link, watching] = yield* Transport.pair()
    yield* host.serve(null, watching)
    const viewer = yield* SessionHost.join(CupGame, link, { ...wire, match, player: null })
    assert.equal(viewer.player, null)
    for (let at = 0; at < 8; at++) {
      yield* client.tick()
      yield* Effect.yieldNow
      yield* Effect.orDie(host.advance())
    }
    for (let tries = 0; tries < 20 && viewer.session.confirmed.tick < host.session.confirmed.tick; tries++) {
      yield* Effect.yieldNow
      yield* client.settle
      yield* viewer.settle
    }
    assert.equal(viewer.session.confirmed.tick, host.session.confirmed.tick)
    assert.equal(viewer.session.checkpoint(), host.session.checkpoint())
    // Whatever a spectator sends, the authority holds no member it could speak for.
    yield* link.send(viewer.wire.input(match, host.session.confirmed.tick + 1, { "0": {
      actions: {}, groups: []
    } }))
    yield* Effect.yieldNow
    yield* Effect.orDie(host.advance())
    assert.deepEqual(host.peers.map(peer => peer.player), ["0", null])
    assert.deepEqual(host.session.confirmed.roster, ["0"])
  })), 5000)

it.effect("rejoining during play holds the seat and resumes on the same match", () =>
  Effect.gen(function*() {
    const { rooms, a, b, c, d } = yield* setup
    const owner = yield* rooms.create(a)
    const other = yield* rooms.join(b, owner.room)
    yield* owner.setReady(true)
    yield* other.setReady(true)
    yield* owner.start
    const spectator = yield* rooms.spectate(c, owner.room)
    assert.equal((yield* Effect.flip(rooms.spectate(d, owner.room))).reason, "full")
    assert.equal((yield* Effect.flip(rooms.join(d, owner.room))).reason, "started")
    const { client: mirror, link: seats } = yield* aboard(spectator, false)
    // The seat that the lobby gave somebody is their slot in the match, whoever comes first.
    const { client: guest } = yield* aboard(other)
    const { client } = yield* aboard(owner)
    assert.deepEqual([client, guest, mirror].map(({ mine }) => mine.map(({ player }) => player)), [["0"], ["1"], []])
    yield* TestClock.adjust(17)
    // One link per membership: a second one is refused and closed without disturbing the first.
    const [ignored, duplicate] = yield* Transport.pair()
    assert.equal((yield* Effect.flip(owner.serve(duplicate)))._tag, "RoomFailure")
    assert.equal((yield* Effect.flip(ignored.receive)).reason, "closed")
    client.session.press("0", Pad.Trim)
    yield* Effect.orDie(client.advance())
    yield* TestClock.adjust(68)
    const before = client.session.confirmed.tick
    yield* owner.disconnect
    const resumed = yield* rooms.reconnect(a, owner.resumeToken)
    const { client: returned, link: second } = yield* aboard(resumed)
    // The seat was held, so the match is the same one and the peer resumes from where it had got to.
    assert.deepEqual(returned.mine.map(({ player }) => player), ["0"])
    assert.ok(returned.session.confirmed.tick >= before)
    yield* TestClock.adjust(102)
    yield* returned.settle
    yield* mirror.settle
    assert.equal(returned.session.confirmed.tick, mirror.session.confirmed.tick)
    assert.equal(returned.session.checkpoint(), mirror.session.checkpoint())
    yield* second.close
    yield* TestClock.adjust(499)
    assert.equal((yield* other.read).phase, "playing")
    yield* TestClock.adjust(1)
    assert.deepEqual(yield* rooms.list, [])
    yield* other.awaitEnd
    assert.equal((yield* Effect.flip(seats.receive)).reason, "closed")
  }), 5000)

// A fixture with one confirmed event, so a policy that fails has exactly one tick to fail on.
class Ping extends Message.make("Ping") {}
class Beacon extends Node.Service<Beacon>()("Beacon", {
  make: () => Effect.asVoid(Node.after("1 millis", Node.announce(new Ping())))
}) {}
const BeaconGame = Node.simulation(Beacon, { emits: [Ping] })

it.effect("host policy failure closes the room, releases the roster and reaches the member's typed exit", () =>
  Effect.gen(function*() {
    const guests = yield* SessionAuth.guests()
    const a = yield* guests.issue("Alba"), b = yield* guests.issue("Bea")
    const policy = Policy.onConfirmed(BeaconGame, Ping, () => Effect.fail("service down"))
    const rooms = yield* Rooms.open(plan => Room.open(BeaconGame, { ...plan, policies: [policy] }), {
      teams: ["sun", "sea"], authenticate: guests.authenticate
    })
    const owner = yield* rooms.create(a.credential)
    const other = yield* rooms.join(b.credential, owner.room)
    yield* owner.setReady(true)
    yield* other.setReady(true)
    yield* owner.start
    yield* TestClock.adjust(500)
    assert.equal(yield* Effect.flip(other.awaitEnd), "service down")
    assert.deepEqual(yield* rooms.list, [])
    assert.notEqual((yield* rooms.create(a.credential)).room, owner.room)
  }), 5000)

it.effect("room administration and directory scope close all admissions and active transports", () =>
  Effect.gen(function*() {
    const scope = yield* Scope.make()
    const { rooms, a, b } = yield* setup.pipe(Scope.provide(scope))
    const waiting = yield* rooms.create(a)
    yield* rooms.close(waiting.room)
    yield* waiting.awaitEnd
    const owner = yield* rooms.create(a)
    const other = yield* rooms.join(b, owner.room)
    yield* owner.setReady(true)
    yield* other.setReady(true)
    yield* owner.start
    const [link, remote] = yield* Transport.pair()
    yield* link.send(greeting(CupGame, other.room))
    yield* Effect.forkScoped(other.serve(remote))
    yield* TestClock.adjust(17)
    yield* link.receive
    yield* Scope.close(scope, Exit.void)
    assert.equal((yield* Effect.flip(link.receive)).reason, "closed")
    assert.equal((yield* Effect.flip(rooms.list)).reason, "closed")
  }), 5000)

it.effect("idle reservations wake at their deadline and preempt a later invitation without polling", () =>
  Effect.gen(function*() {
    const guests = yield* SessionAuth.guests()
    const rooms = yield* Rooms.open(plan => Room.open(CupGame, plan), {
      teams: ["sun", "sea"], authenticate: guests.authenticate, graceMs: 75, inviteMs: 1000
    })
    const owner = yield* rooms.create((yield* guests.issue("Owner")).credential)
    yield* owner.invite()
    let ended = false
    yield* Effect.forkScoped(Effect.andThen(owner.awaitEnd, Effect.sync(() => { ended = true })))
    yield* TestClock.adjust(20)
    yield* owner.disconnect
    yield* TestClock.adjust(74)
    assert.equal(ended, false)
    yield* TestClock.adjust(1)
    assert.equal(ended, true)
  }), 5000)

it.effect("larger teams balance by roster order, protect reserved seats and transfer leadership", () =>
  Effect.gen(function*() {
    const guests = yield* SessionAuth.guests()
    const rooms = yield* Rooms.open(plan => Room.open(CupGame, plan), {
      teams: ["red", "red", "blue", "blue"], authenticate: guests.authenticate
    })
    const enter = (name: string) => Effect.flatMap(guests.issue(name), t => rooms.matchmake(t.credential))
    const owner = yield* enter("First")
    const second = yield* enter("Next")
    const invitation = yield* owner.invite()
    yield* second.disconnect
    const third = yield* enter("Third")
    yield* enter("Last")
    assert.deepEqual((yield* owner.read).members.map(p => p.role === "player" && p.seat), [0, 2, 1, 3])
    yield* owner.leave
    const listing = (yield* rooms.list)[0]!
    assert.equal(listing.occupied, 3)
    assert.ok(!("members" in listing) && !("owner" in listing))
    const room = yield* third.read
    assert.equal(room.owner, room.members[1]!.id)
    const extra = yield* guests.issue("Late")
    assert.equal((yield* Effect.flip(rooms.accept(extra.credential, invitation))).reason, "invitation")
  }), 5000)

it.effect("a refused start leaves the lobby usable and releases the launch reservation", () =>
  Effect.gen(function*() {
    const { rooms, a, b } = yield* setup
    const host = yield* rooms.create(a)
    const guest = yield* rooms.join(b, host.room)
    yield* host.setReady(true)
    for (let i = 0; i < 2; i++) {
      assert.equal((yield* Effect.flip(host.start)).reason, "notReady")
      assert.equal((yield* host.read).phase, "lobby")
    }
    yield* guest.setReady(true)
    assert.equal((yield* Effect.flip(guest.start)).reason, "forbidden")
    // Two starts at once hand the room one match, and the one that lost released the reservation it took.
    const [x, y] = yield* Effect.all([Effect.exit(host.start), Effect.exit(host.start)],
      { concurrency: "unbounded" })
    assert.notEqual(Exit.isSuccess(x), Exit.isSuccess(y))
    assert.equal((yield* host.read).phase, "playing")
    assert.equal((yield* Effect.flip(host.start)).reason, "started")
  }), 5000)

it.live("a room admits an authenticated guest to a kernel session and refuses a revoked credential", () =>
  Effect.gen(function*() {
    const guests = yield* SessionAuth.guests()
    const ticket = yield* guests.issue("Alba")
    const identity = yield* guests.authenticate(ticket.credential)
    assert.equal(identity.name, "Alba")

    const server = yield* SessionHost.host(
      Session.online(RaceGame, { room: "harbor", seats: 1, props: { laps: 1 } }),
      { match: "harbor", signature: "harbor/1" }
    )
    const [link, remote] = yield* Transport.pair()
    // The room decides who may play; the host only moves packets.
    yield* server.serve("0", remote)
    const client = yield* SessionHost.join(RaceGame, link, {
      match: "harbor", signature: "harbor/1", player: "0"
    })
    for (let at = 0; at < 6; at++) {
      const before = server.session.confirmed.tick
      yield* client.tick()
      for (let tries = 0; tries < 100 && server.session.confirmed.tick === before; tries++) {
        yield* Effect.sleep("1 millis")
        yield* server.advance()
      }
    }
    for (let tries = 0; tries < 100 && client.session.confirmed.tick < 6; tries++) {
      yield* Effect.sleep("1 millis")
      yield* client.settle
    }
    assert.equal(client.session.checkpoint(), server.session.checkpoint())
    assert.equal(client.session.confirmed.tick, 6)

    yield* guests.revoke(ticket.credential)
    assert.equal((yield* Effect.flip(guests.authenticate(ticket.credential))).reason, "invalid")
  }))

it.effect("a private room can start alone, and the game plays for whoever is missing", () =>
  Effect.gen(function*() {
    const { rooms, a, b } = yield* setup
    const waiting = yield* rooms.create(b, { visibility: "private" })
    yield* waiting.setReady(true)
    assert.equal((yield* Effect.flip(waiting.start)).reason, "notReady")
    const owner = yield* rooms.create(a, { visibility: "private", alone: true })
    assert.equal((yield* Effect.flip(owner.start)).reason, "notReady")
    yield* owner.setReady(true)
    yield* owner.start
    const { client } = yield* aboard(owner)
    for (let i = 0; i < 200; i++) {
      yield* client.advance(Input.neutral)
      yield* TestClock.adjust(1000 / 30)
    }
    yield* client.settle
    const { players, game } = client.session.confirmed
    assert.deepEqual(players.map(({ here }) => here), [true, false])
    const [red = 0, blue = 0] = game.read(({ boats }) => Effect.forEach(boats, boat => boat.sailed))
    assert.ok(red > 0 && blue > red, `${red}, ${blue}`)
  }), 10_000)
