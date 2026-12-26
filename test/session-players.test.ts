/**
 * Who is in a match, as the game and every other machine see it: a slot that stays, an id that nobody had before, and
 * whether somebody is at the controls. The matches here run through the real host, over links that open and close.
 */
import { Effect, Exit, Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Session, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { SessionHost } from "arcadekit/server"
import { Property, Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"

/** One runner for each player, in the lane that their slot names. */
class Runner extends Node.Service<Runner>()("Runner", {
  make: (props: { readonly player: Player.Id; readonly lane: number }) => Effect.succeed(props)
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*() {
    const runners = yield* Node.group("Runners", Runner)
    yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
      yield* runners.spawn({ player, lane: (yield* Player.all).find(({ id }) => id === player)!.slot })
    }))
    yield* Node.connect(Node.left, player => runners.free(runner => runner.player === player))
    /** How often somebody's link went down, which only shows in `here`. */
    const drops = yield* Node.state(0), away = yield* Node.state<readonly string[]>([])
    yield* Node.process(Effect.gen(function*() {
      const gone = (yield* Player.all).flatMap(({ id, here }) => here ? [] : [id as string]), before = yield* away.get
      yield* drops.update(n => n + gone.filter(id => !before.includes(id)).length)
      yield* away.set(gone)
    }))
    const lanes = Effect.map(runners.all, all => all.map(({ player, lane }) => `${player}:${lane}`))
    return { lanes, drops: drops.get, players: Player.all }
  })
}) {}
const TrackGame = Node.simulation(Track)
const room = { match: "track", maxPlayers: 3 }
const open = (seats: number, options: { readonly record?: boolean } = {}) =>
  SessionHost.host(Session.online(TrackGame, { room: "track", seats }), { ...room, ...options })
type Host = Effect.Success<ReturnType<typeof open>>
const lanes = ({ session }: Pick<Host, "session">) => session.read(track => track.lanes)
const people = ({ session }: Pick<Host, "session">) =>
  session.read(track => track.players).map(({ id, slot, here }) => `${id}:${slot}${here ? "" : " away"}`)

/** Take a seat in a scope of its own, so that the test decides when it is given up. */
const sit = (host: Host, player?: string) => Effect.gen(function*() {
  const scope = yield* Scope.fork(yield* Effect.scope)
  const seat = yield* Effect.provideService(host.admit(player === undefined ? {} : { player }), Scope.Scope, scope)
  return { ...seat, leave: Scope.close(scope, Exit.void) }
})
/** Join over a link of its own, which closes without the seat. */
const link = (seat: SessionHost.Seat) => Effect.gen(function*() {
  const scope = yield* Scope.fork(yield* Effect.scope), [here, there] = yield* Transport.pair()
  yield* Effect.provideService(seat.serve(there), Scope.Scope, scope)
  const client = yield* SessionHost.join(TrackGame, here, { ...room, player: seat.player })
  return { client, cut: Scope.close(scope, Exit.void) }
})
const settle = (host: Host, client: SessionHost.Client) => Effect.gen(function*() {
  for (let i = 0; i < 50 && client.session.confirmed.tick < host.session.confirmed.tick; i++) {
    yield* Effect.yieldNow
    yield* client.settle
  }
})

describe("a slot", () => {
  it.effect("stays with its player when somebody before them leaves, and goes to the next one who joins", () =>
    Effect.gen(function*() {
      const host = yield* open(0)
      const first = yield* sit(host)
      yield* sit(host)
      yield* host.advance()
      expect(lanes(host)).toEqual(["0:0", "1:1"])
      yield* first.leave
      yield* host.advance()
      expect(lanes(host)).toEqual(["1:1"])
      // The newcomer takes the lane that is free, and not the name of whoever had it.
      expect((yield* sit(host)).player).toBe("2")
      yield* host.advance()
      expect([...lanes(host)].sort()).toEqual(["1:1", "2:0"])
      expect(host.session.state.roster).toEqual(["2", "1"])
    }))

  it.effect("is the same on a machine that joins later, and in a replay", () => Effect.gen(function*() {
    const host = yield* open(0, { record: true })
    const first = yield* sit(host), second = yield* sit(host)
    const early = yield* link(second)
    yield* host.advance()
    yield* first.leave
    yield* host.advance()
    const third = yield* sit(host)
    const late = yield* link(third)
    for (let i = 0; i < 5; i++) {
      yield* early.client.advance()
      yield* late.client.advance()
      yield* host.advance()
    }
    for (const { client } of [early, late]) {
      yield* settle(host, client)
      expect(client.session.confirmed.tick).toBe(host.session.confirmed.tick)
      expect(client.session.checkpoint()).toBe(host.session.checkpoint())
    }
    expect(people(host)).toEqual(["2:0", "1:1"])
    const tape = yield* Replay.decode(Replay.encode(host.session.recording()!))
    expect((yield* Replay.run(TrackGame, tape)).checkpoint).toBe(host.session.checkpoint())
  }))

  it.effect("is kept by a session on this machine too", () => Effect.gen(function*() {
    const game = yield* Session.run(Session.local(TrackGame, { seats: 3 }))
    yield* game.tick()
    expect(lanes({ session: game })).toEqual(["0:0", "1:1", "2:2"])
    game.seat(1)
    yield* game.tick()
    expect(people({ session: game })).toEqual(["0:0"])
  }))
})

describe("an id", () => {
  it.effect("is never one that a player had before, and keeps clear of the names a caller chose", () =>
    Effect.gen(function*() {
      const host = yield* open(1), given: string[] = []
      const own = yield* sit(host)
      for (let i = 0; i < 3; i++) {
        const seat = yield* sit(host)
        given.push(seat.player)
        yield* host.advance()
        yield* seat.leave
        yield* host.advance()
      }
      const named = yield* sit(host, "7")
      given.push(named.player, (yield* sit(host)).player)
      expect(given).toEqual(["1", "2", "3", "7", "8"])
      expect(own.player).toBe("0")
    }))
})

describe("whether a player is here", () => {
  it.effect("follows the link and not the seat, and every machine and the replay see it in the same tick", () =>
    Effect.gen(function*() {
      const host = yield* open(0, { record: true })
      const [one, two] = [yield* sit(host), yield* sit(host)]
      const watcher = yield* link(one)
      let other = yield* link(two)
      const beat = Effect.gen(function*() {
        yield* watcher.client.advance()
        yield* host.advance()
      })
      /** A linked player has to say what they do, or the match cannot confirm its ticks. */
      const together = Effect.andThen(Effect.suspend(() => other.client.advance()), beat)
      yield* together
      expect(people(host)).toEqual(["0:0", "1:1"])
      yield* other.cut
      yield* Effect.repeat(beat, { times: 3 })
      expect(people(host)).toEqual(["0:0", "1:1 away"])
      other = yield* link(two)
      yield* Effect.repeat(together, { times: 9 })
      expect(people(host)).toEqual(["0:0", "1:1"])
      // They never left: the runner is the one from before, and the game counted one drop.
      expect(lanes(host)).toEqual(["0:0", "1:1"])
      expect(host.session.read(track => track.drops)).toBe(1)
      yield* settle(host, watcher.client)
      expect(watcher.client.session.checkpoint()).toBe(host.session.checkpoint())
      const tape = yield* Replay.decode(Replay.encode(host.session.recording()!))
      expect(tape.players.map(({ players }) => players.map(({ here }) => here))).toEqual([[true, true], [true, false], [true, true]])
      expect((yield* Replay.run(TrackGame, tape)).checkpoint).toBe(host.session.checkpoint())
    }))

  it.effect("is true for a member that the host itself gives a frame", () => Effect.gen(function*() {
    const host = yield* open(2)
    yield* host.advance({ "0": Input.neutral })
    expect(people(host)).toEqual(["0:0", "1:1 away"])
  }))

  it.effect("costs nothing on the wire while nobody comes, goes or drops", () => Effect.gen(function*() {
    const host = yield* open(0), seat = yield* sit(host), [here, there] = yield* Transport.pair()
    yield* seat.serve(there)
    yield* Effect.repeat(host.advance({ "0": Input.neutral }), { times: 4 })
    yield* sit(host)
    yield* Effect.repeat(host.advance({ "0": Input.neutral }), { times: 2 })
    yield* here.receive
    const told: (readonly string[] | undefined)[] = []
    for (let i = 0; i < 8; i++) told.push(host.wire.receiveCommit("track", yield* here.receive).players?.map(({ id }) => id))
    expect(told).toEqual([["0"], undefined, undefined, undefined, undefined, ["0", "1"], undefined, undefined])
  }))

  it.effect("can be played out in a story", () => Effect.gen(function*() {
    const [one, two] = [Player.Id.make("0"), Player.Id.make("1")]
    const story = yield* Story.simulate(TrackGame, { roster: [one, two] })
    story.tick()
    story.drop(two)
    story.tick(5)
    expect(story.read(track => track.players)[1]).toEqual({ id: two, slot: 1, here: false })
    story.back(two)
    story.tick()
    expect(story.read(track => track.drops)).toBe(1)
    expect(story.read(track => track.players)[1]).toMatchObject({ here: true })
  }))
})

describe("what a game says of itself", () => {
  const Small = Node.simulation(Track, { players: 2, rate: 30, version: 3 })
  const small = (seats: number) => Session.online(Small, { room: "small", seats })

  it.effect("limits the players of every session and is how many a room takes", () => Effect.gen(function*() {
    expect(() => Session.local(Small, { seats: 3 })).toThrow(RangeError)
    expect(() => small(3)).toThrow(RangeError)
    const host = yield* SessionHost.host(small(0), { match: "small" })
    yield* host.admit()
    yield* host.admit()
    expect(yield* Effect.flip(host.admit())).toMatchObject({ reason: "full" })
  }))

  it.effect("is told to a test, which then opens a game for one with one player", () => Effect.gen(function*() {
    const Solo = Node.simulation(Track, { players: 1 })
    expect((yield* Story.simulate(Solo)).state.roster).toEqual(["0"])
    yield* Property.check(Solo, { runs: 3, maxTicks: 5, invariant: ({ state }) => state.roster.length === 1 })
  }))

  it.effect("sets the length of its tick, and refuses a clock that disagrees", () => Effect.gen(function*() {
    const host = yield* SessionHost.host(small(1), { match: "small" })
    expect(host.rate).toBe(30)
    const game = yield* Session.run(Session.local(Small, { seats: 1 }))
    expect(JSON.parse(game.checkpoint())).toMatchObject({ tree: { dt: 1 / 30 } })
    const wrong = Effect.exit(Effect.suspend(() => Session.run(Session.local(Small, { seats: 1 }), { dt: Tick.fixed(60).dt })))
    expect(Exit.isFailure(yield* wrong)).toBe(true)
  }))

  it.effect("turns away a peer whose game has other rules, with no signature given", () => Effect.gen(function*() {
    const Older = Node.simulation(Track, { players: 2, rate: 30, version: 2 })
    const host = yield* SessionHost.host(small(1), { match: "small" })
    const [here, there] = yield* Transport.pair()
    yield* host.serve("0", there)
    const joining = SessionHost.join(Older, here, { match: "small", player: "0" })
    expect(String(yield* Effect.exit(joining))).toContain("Expected version 2 of Track, not 3")
  }))
})
