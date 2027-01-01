/**
 * Several players on one link: a couch in a room. The machine says which of its seats play and may change its mind, and
 * the host gives it players and takes them back.
 */
import { Effect, Exit, Scope, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player } from "arcadekit"
import { TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { joinHost, many, openHost } from "./hosting.ts"

const Pad = Input.actions("Machines", {
  Push: Input.axis({ steps: 4 })
})
class Sign extends Message.player("Machines.Sign", { by: Schema.String }) {}

/** A walker that remembers who has steered it, so nobody can be steered from two places without the test seeing it. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me
    const x = yield* Node.state(0), signed = yield* Node.state<readonly string[]>([])
    yield* Node.connect(Node.told(Sign), ({ by }) => signed.update(all => all.includes(by) ? all : [...all, by]))
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Push }) => x.update(x => x + Push)))
    return { id, x: x.get, signed: signed.get }
  })
}) {}
class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.gen(function*() {
    const walkers = yield* Player.each("Walkers", Walker)
    const log = yield* Node.state<readonly string[]>([])
    yield* Node.connect(Player.joined, ({ id: player }) => log.update(all => [...all, `+${player}`]))
    yield* Node.connect(Player.left, ({ id: player }) => log.update(all => [...all, `-${player}`]))
    return {
      log: log.get,
      walkers: Effect.flatMap(walkers.all, Effect.forEach(({ id, x, signed }) => Effect.all({ id: Effect.succeed(id), x, signed })))
    }
  })
}) {}
const YardGame = Node.simulation(Yard, { input: [Pad], accepts: [Sign] })

const push: Input.Frame = { actions: { [Pad.Push.id]: 1 }, groups: [] }
const settle = Effect.gen(function*() { for (let i = 0; i < 5; i++) yield* Effect.yieldNow })

/** An empty match with places for some, and the machines that come and go. */
const yard = (maxPlayers = 4, options: { readonly pause?: { readonly seconds: number } } = {}) => Effect.gen(function*() {
  const host = yield* openHost(many(YardGame, { room: "yard", seats: 0 }), { maxPlayers, record: true, ...options })
  const machines: Machine[] = []
  type Client = Effect.Success<ReturnType<typeof entering>>
  interface Machine {
    readonly name: string
    readonly client: Client
    readonly link: TestNetwork.Link
    readonly leave: Effect.Effect<void>
  }
  const entering = (link: TestNetwork.Link) => joinHost(YardGame, link.client, { match: "yard" })
  const enter = (name: string, playing: readonly number[], network: TestNetwork.Options = {}, players = 4) =>
    Effect.gen(function*() {
      const scope = yield* Effect.flatMap(Effect.scope, Scope.fork)
      const link = yield* Scope.provide(TestNetwork.pair({ capacity: 1024, latency: 1, ...network }), scope)
      yield* Scope.provide(host.link(link.server, { players, playing }), scope)
      link.advance(20)
      const client = yield* Scope.provide(entering(link), scope)
      client.play(playing)
      const machine: Machine = {
        name, client, link,
        leave: Effect.suspend(() => {
          machines.splice(machines.indexOf(machine), 1)
          return Scope.close(scope, Exit.void)
        })
      }
      machines.push(machine)
      return machine
    })
  /** Every seat signs what it sends with the machine and the seat, in every tick. */
  const signed = ({ name }: Machine): readonly Input.Frame[] =>
    [0, 1, 2, 3].map(seat => Input.raise(push, new Sign({ by: `${name}${seat}` })))
  const beat = (times = 1, before: (at: number) => Effect.Effect<void, unknown, Scope.Scope> = () => Effect.void) =>
    Effect.gen(function*() {
      for (let i = 0; i < times; i++) {
        yield* Effect.orDie(before(i))
        for (const machine of machines) yield* Effect.orDie(machine.client.advance(signed(machine)))
        yield* settle
        yield* Effect.orDie(host.advance())
        yield* settle
        for (const { link } of machines) link.advance()
        yield* settle
      }
    })
  const walkers = () => host.session.read(yard => yard.walkers)
  /** The marks that the walkers have, by player. */
  const marks = () => Object.fromEntries(walkers().map(({ id, signed }) => [id, signed]))
  return { host, enter, beat, walkers, marks, machines }
})
const playing = (machine: { readonly client: { readonly mine: readonly { readonly seat: number; readonly player: string }[] } }) =>
  Object.fromEntries(machine.client.mine.map(({ seat, player }) => [seat, player]))

describe("a machine with several players", () => {
  it.effect("has a player for each seat from its first tick, and each is steered from that seat", () => Effect.gen(function*() {
    const { host, enter, beat, marks } = yield* yard()
    const couch = yield* enter("a", [0, 1]), alone = yield* enter("b", [0])
    expect(playing(couch)).toEqual({ 0: "0", 1: "1" })
    expect(playing(alone)).toEqual({ 0: "2" })
    yield* beat(30)
    expect(marks()).toEqual({ "0": ["a0"], "1": ["a1"], "2": ["b0"] })
    expect(host.peers.map(({ player, players }) => ({ player, players })))
      .toEqual([{ player: "0", players: ["0", "1"] }, { player: "2", players: ["2"] }])
    expect(couch.client.session.confirmed.players).toEqual(["0", "1", "2"].map((id, slot) => ({ id, slot, here: true })))
  }))

  it.effect("starts with nobody when it only watches, and somebody can sit down later", () => Effect.gen(function*() {
    const { enter, beat, marks, walkers } = yield* yard()
    const machine = yield* enter("a", [])
    yield* beat(10)
    expect(machine.client.mine).toEqual([])
    expect(walkers()).toEqual([])
    machine.client.play([1])
    yield* beat(20)
    expect(playing(machine)).toEqual({ 1: "0" })
    expect(marks()).toEqual({ "0": ["a1"] })
  }))

  it.effect("gives the player of a seat back and gets another one, never one who has left", () => Effect.gen(function*() {
    const { host, enter, beat, marks } = yield* yard()
    const machine = yield* enter("a", [0, 1])
    yield* beat(20)
    machine.client.play([0])
    yield* beat(20)
    expect(playing(machine)).toEqual({ 0: "0" })
    expect(marks()).toEqual({ "0": ["a0"] })
    machine.client.play([0, 1])
    yield* beat(20)
    expect(playing(machine)).toEqual({ 0: "0", 1: "2" })
    expect(marks()).toEqual({ "0": ["a0"], "2": ["a1"] })
    expect(host.session.read(yard => yard.log)).toEqual(["+0", "+1", "-1", "+2"])
  }))

  it.effect("gives a seat no player while the match is full, and gives it one when somebody leaves", () => Effect.gen(function*() {
    const { enter, beat, marks } = yield* yard(3)
    const first = yield* enter("a", [0, 1]), second = yield* enter("b", [0, 1])
    yield* beat(20)
    expect(playing(second)).toEqual({ 0: "2" })
    first.client.play([1])
    yield* beat(20)
    expect(playing(second)).toEqual({ 0: "2", 1: "3" })
    expect(marks()).toEqual({ "1": ["a1"], "2": ["b0"], "3": ["b1"] })
  }))

  it.effect("has no more players than its link may have, whatever it asks for", () => Effect.gen(function*() {
    const { enter, beat, walkers } = yield* yard()
    const greedy = yield* enter("a", [0], {}, 2), watching = yield* enter("b", [], {}, 0)
    greedy.client.play([0, 1, 2, 3])
    watching.client.play([0])
    yield* beat(20)
    expect(playing(greedy)).toEqual({ 0: "0", 1: "1" })
    expect(watching.client.mine).toEqual([])
    expect(walkers()).toHaveLength(2)
  }))

  it.effect("takes all its players along when it leaves or its link breaks", () => Effect.gen(function*() {
    const { host, enter, beat, marks } = yield* yard()
    const first = yield* enter("a", [0, 1]), second = yield* enter("b", [0])
    yield* beat(20)
    yield* first.leave
    yield* beat(20)
    expect(marks()).toEqual({ "2": ["b0"] })
    expect(host.members).toEqual(["2"])
    yield* second.leave
    yield* beat(5)
    expect(host.members).toEqual([])
  }))

  it.effect("is heard again after its ask was lost", () => Effect.gen(function*() {
    const { host, enter, beat } = yield* yard()
    const machine = yield* enter("a", [0])
    yield* beat(20)
    machine.link.shape({ latency: 1, upstream: { loss: 1 } })
    machine.client.play([0, 1])
    yield* beat(10)
    expect(playing(machine)).toEqual({ 0: "0" })
    machine.link.shape({ latency: 1 })
    yield* beat(30)
    expect(playing(machine)).toEqual({ 0: "0", 1: "1" })
    // Once it was heard it is not said again: every packet after that is a frame.
    const { received } = host.peers[0]!
    yield* beat(60)
    expect(host.peers[0]!.received - received).toBe(60)
  }))

  it.effect("keeps the match going when one of its seats sends nothing yet", () => Effect.gen(function*() {
    const { host, enter, beat } = yield* yard()
    const { client } = yield* enter("a", [0], { latency: 4 })
    yield* beat(60)
    let behind = 0
    const waited = Effect.sync(() => {
      behind = Math.max(behind, host.session.state.tick - host.session.confirmed.tick)
    })
    yield* beat(20, () => waited)
    const before = behind
    // Its machine hears of the new player only several ticks later, and nobody waits for that.
    client.play([0, 1])
    yield* beat(40, () => waited)
    expect(client.mine).toHaveLength(2)
    expect(behind).toBe(before)
  }))
})

describe("a link of a match", () => {
  const own: Input.Frame = { actions: { [Pad.Push.id]: 0.5 }, groups: [] }
  /** A match of the players "0" and "1", in which a tick waits one tick for a player who says nothing. */
  const open = openHost(many(YardGame, { room: "yard", seats: 2 }), { confirmationDelay: 1 })
  const link = (host: Effect.Success<typeof open>, player: string | null) => Effect.gen(function*() {
    const [here, there] = yield* Transport.pair()
    yield* host.serve(player, there)
    return here
  })

  it.live("speaks for its own players alone, and for nobody when it only watches", () => Effect.gen(function*() {
    const host = yield* open, one = yield* link(host, "1"), watcher = yield* link(host, null), zero = yield* link(host, "0")
    yield* one.send(host.wire.input("yard", 2, { "0": push }))
    yield* watcher.send(host.wire.input("yard", 1, { "1": push }))
    yield* zero.send(host.wire.input("yard", 1, { "0": Input.neutral }))
    yield* one.send(host.wire.input("yard", 1, { "1": own }))
    yield* settle
    for (let i = 0; i < 3; i++) yield* host.advance()
    expect(host.peers.map(({ player, received, heard }) => [player, received, heard])).toEqual([["1", 2, 1], [null, 1, 0], ["0", 1, 1]])
    expect(host.session.line.inputAt(1)!.frames).toEqual({ "0": Input.neutral, "1": own })
    expect(host.session.line.inputAt(2)!.frames["0"]).toEqual(Input.neutral)
  }))

  it.live("ends when the host closes", () => Effect.gen(function*() {
    const here = yield* Effect.scoped(Effect.tap(Effect.flatMap(open, host => link(host, "1")), here => here.receive))
    expect((yield* Effect.flip(here.receive)).reason).toBe("closed")
  }))
})

describe("a pause that a machine with several players asks for", () => {
  it.effect("uses up the time of everybody at it, and a new player there has no more", () => Effect.gen(function*() {
    const { host, enter, beat } = yield* yard(4, { pause: { seconds: 1 } })
    const couch = yield* enter("a", [0, 1]), other = yield* enter("b", [0])
    yield* beat(20)
    couch.client.freeze(true)
    let held = 0
    yield* beat(200, () => Effect.sync(() => { if (host.paused) held++ }))
    expect(held).toBeGreaterThan(55)
    expect(held).toBeLessThanOrEqual(60)
    couch.client.play([0, 1, 2])
    held = 0
    yield* beat(60, () => Effect.sync(() => { if (host.paused) held++ }))
    expect(held).toBe(0)
    // Somebody else has their own time.
    couch.client.freeze(false)
    other.client.freeze(true)
    yield* beat(20)
    expect(host.paused).toMatchObject({ by: "2" })
  }))
})

function generator(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
  return { next, below: (limit: number) => Math.floor(next() * limit) }
}

/** Machines come and go, seats too, over a link that loses, repeats and reorders what they send. */
const riot = (seed: number) => Effect.gen(function*() {
  const random = generator(seed), wrong: string[] = []
  const places = 2 + random.below(4)
  const { host, enter, beat, walkers, machines } = yield* yard(places)
  let named = 0
  const wishes = new Map<string, readonly number[]>()
  const some = () => [0, 1, 2, 3].filter(() => random.next() < 0.45)
  /** Whom each seat has played, so that nobody is ever found at two of them. */
  const owners = new Map<string, string>()
  const change = Effect.gen(function*() {
    if (machines.length < 4 && random.next() < 0.04) {
      const name = `m${named++}/`, seats = some()
      wishes.set(name, seats)
      yield* enter(name, seats, {
        seed: seed * 97 + named, latency: 1 + random.below(4), jitter: random.below(2),
        upstream: { latency: 1 + random.below(4), jitter: 1, loss: 0.08, duplicate: 0.08, reorder: true }
      })
    }
    for (const machine of [...machines]) {
      if (random.next() < 0.004) yield* machine.leave
      else if (random.next() < 0.03) {
        const seats = some()
        wishes.set(machine.name, seats)
        machine.client.play(seats)
      }
    }
  })
  const check = Effect.sync(() => {
    const all = host.peers.flatMap(({ players }) => players)
    if (new Set(all).size !== all.length) wrong.push("a player at two links")
    if (all.length > places) wrong.push("more players than places")
    for (const { name, client } of machines) for (const { seat, player } of client.mine) {
      const by = owners.get(player) ?? `${name}${seat}`
      owners.set(player, by)
      if (by !== `${name}${seat}`) wrong.push(`${player} went from ${by} to ${name}${seat}`)
    }
    for (const { id, signed } of walkers()) if (signed.length > 1 || signed[0] !== undefined && signed[0] !== (owners.get(id) ?? signed[0])) {
      wrong.push(`${id} was steered by ${signed}`)
    }
  })
  yield* beat(400, () => Effect.andThen(change, check))
  // A quiet end, in which everybody hears everything.
  for (const { link } of machines) link.shape({ latency: 1 })
  yield* beat(60, () => check)
  for (const { name, client } of machines) {
    const wanted = wishes.get(name)!, got = client.mine.map(({ seat }) => seat)
    if (got.some(seat => !wanted.includes(seat))) wrong.push(`${name} plays from ${got} and asked for ${wanted}`)
    if (got.length < wanted.length && host.members.length < places) wrong.push(`${name} waits for a place that is there`)
  }
  for (const { link } of machines) link.advance(10)
  yield* settle
  const { tick } = host.session.confirmed, checkpoint = host.session.checkpoint()
  for (const { name, client } of machines) {
    yield* Effect.orDie(client.settle)
    if (client.session.confirmed.tick !== tick) wrong.push(`${name} is at ${client.session.confirmed.tick} and not at ${tick}`)
    else if (client.session.checkpoint() !== checkpoint) wrong.push(`${name} has another match`)
  }
  return { wrong: [...new Set(wrong)], players: owners.size, rollbacks: machines.reduce((n, { client }) => n + client.session.progress().rollbacks, 0) }
}).pipe(Effect.scoped)

it.effect("keeps everybody at their own seat and in the same match, whoever comes and goes", () => Effect.gen(function*() {
  const wrong: string[] = []
  let players = 0, rollbacks = 0
  for (let seed = 1; seed <= 12; seed++) {
    const outcome = yield* riot(seed)
    players += outcome.players
    rollbacks += outcome.rollbacks
    wrong.push(...outcome.wrong.map(what => `seed ${seed}: ${what}`))
  }
  expect(wrong).toEqual([])
  expect(players).toBeGreaterThan(100)
  expect(rollbacks).toBeGreaterThan(100)
}), 60_000)
