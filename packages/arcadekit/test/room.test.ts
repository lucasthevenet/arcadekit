/**
 * A room: it greets the machines that come, lets them in under a key, keeps their players while they are away, and lets
 * them go.
 */
import { Effect, Exit, Fiber, Layer, Option, Schema, Scope } from "effect"
import { TestClock } from "effect/testing"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Node, Player, Policy, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { greeting, type Said } from "./fixtures/greeting.ts"
import { joinHost, sessionProtocol } from "./hosting.ts"

const Pad = Input.actions("Club", {
  Push: Input.axis({ steps: 4 })
})
const PadKeys = Input.bind(Pad, { Push: [Input.keys("KeyA", "KeyD")] })
class Sign extends Message.player("Club.Sign", { by: Schema.String }) {}
class Whistle extends Message.authority("Whistle", { by: Schema.String }) {}
class Tenth extends Message.make("Tenth") {}

/** A walker that remembers who has steered it. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me
    const x = yield* Node.state(0), signed = yield* Node.state<readonly string[]>([])
    yield* Node.connect(Node.told(Sign), ({ by }) => signed.update(all => all.includes(by) ? all : [...all, by]))
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Push }) => x.update(x => x + Push)))
    return { id, x: x.get, signed: signed.get }
  })
}) {}
class Club extends Node.Service<Club>()("Club", {
  props: Schema.Struct({ song: Schema.optionalKey(Schema.String) }),
  make: Effect.fnUntraced(function*({ song = "none" }: { readonly song?: string }) {
    const walkers = yield* Player.each("Walkers", Walker)
    const log = yield* Node.state<readonly string[]>([]), age = yield* Node.state(0)
    const note = (line: string) => log.update(all => [...all, line])
    yield* Node.connect(Player.joined, ({ id }) => note(`+${id}`))
    yield* Node.connect(Player.left, ({ id }) => note(`-${id}`))
    yield* Node.connect(Node.told(Whistle), ({ by }) => note(`!${by}`))
    yield* Node.process(Effect.gen(function*() {
      yield* age.update(n => n + 1)
      if ((yield* age.get) === 10) yield* Node.announce(new Tenth())
    }))
    return {
      song, log: log.get, age: age.get, hand: walkers.of,
      walkers: Effect.flatMap(walkers.all, Effect.forEach(({ id, x, signed }) => Effect.all({ id: Effect.succeed(id), x, signed })))
    }
  })
}) {}
const ClubGame = Node.simulation(Club, { input: [Pad], players: 4, accepts: [Sign, Whistle], emits: [Tenth], version: 3 })

const push: Input.Frame = { actions: { [Pad.Push.id]: 1 }, groups: [] }
const settle = Effect.gen(function*() { for (let i = 0; i < 8; i++) yield* Effect.yieldNow })
const { version } = sessionProtocol({ game: "Club" })
const hello = (said: Said = {}) => greeting(ClubGame, "club", { rules: 3, ...said })

type Settings = Omit<Room.Options, "name" | "policies" | "shows">
/** A room, and the machines that come and go. */
const club = (options: Settings = {}, enter?: { readonly key?: (name: string) => string | undefined }) => Effect.gen(function*() {
  const home = yield* Effect.flatMap(Effect.scope, Scope.fork)
  const room = yield* Room.open(ClubGame, { name: "club", ...options }).pipe(Scope.provide(home))
  type Client = Effect.Success<ReturnType<typeof join>>
  interface Machine {
    readonly name: string
    readonly client: Client
    readonly link: TestNetwork.Link
    /** How the room let go of it. */
    readonly admitted: Fiber.Fiber<void, Session.Refused | Transport.Failure>
    readonly leave: Effect.Effect<void>
  }
  const machines: Machine[] = []
  const join = (link: TestNetwork.Link) => joinHost(ClubGame, link.client, { match: "club" })
  /** Somebody comes with these seats. Whoever has the same name has the same key. */
  const come = (name: string, seats: readonly number[] = [0], admission: Room.Admission = {}, network: TestNetwork.Options = {}) =>
    Effect.gen(function*() {
      const scope = yield* Effect.flatMap(Effect.scope, Scope.fork)
      const link = yield* Scope.provide(TestNetwork.pair({ capacity: 1024, latency: 1 }), scope)
      yield* link.client.send(hello({ seats }))
      link.advance(2)
      const key = enter?.key ? enter.key(name) : name
      const admitted = yield* Effect.flatMap(Room.greet(link.server), caller =>
        room.admit(caller, { ...(key !== undefined && { key }), ...admission })).pipe(Effect.forkIn(scope, { startImmediately: true }))
      link.advance(2)
      yield* settle
      const client = yield* Scope.provide(join(link), scope)
      link.shape({ latency: 1, ...network })
      client.play(seats)
      const machine: Machine = {
        name, client, link, admitted,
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
  const beat = (times = 1, before: Effect.Effect<void, unknown, Scope.Scope> = Effect.void) => Effect.gen(function*() {
    for (let i = 0; i < times; i++) {
      yield* Effect.orDie(before)
      for (const machine of [...machines]) yield* Effect.ignore(machine.client.advance(signed(machine)))
      yield* settle
      yield* Effect.orDie(room.advance)
      yield* settle
      for (const { link } of machines) link.advance()
      yield* settle
    }
  })
  const walkers = room.read(club => club.walkers)
  const marks = Effect.map(walkers, all => Object.fromEntries(all.map(({ id, signed }) => [id, signed])))
  /** Each player as `id:key`, with a `?` for one who is away. */
  const list = Effect.map(room.members, all => all.map(({ id, key, here }) => `${id}:${key ?? ""}${here ? "" : "?"}`))
  return { room, come, beat, walkers, marks, list, machines, close: Scope.close(home, Exit.void) }
})
const mine = ({ client }: { readonly client: { readonly mine: readonly { readonly seat: number; readonly player: string }[] } }) =>
  Object.fromEntries(client.mine.map(({ seat, player }) => [seat, player]))
/** Why a machine is not in the match any more. */
const refusal = ({ client, link }: { readonly client: { readonly settle: Effect.Effect<void, unknown> }; readonly link: TestNetwork.Link }) =>
  Effect.gen(function*() {
    link.advance(4)
    yield* settle
    return yield* Effect.flip(client.settle)
  })

describe("a machine at the door", () => {
  /** A link whose other end says this first. */
  const saying = (packet: string) => Effect.gen(function*() {
    const [theirs, ours] = yield* Transport.pair()
    yield* theirs.send(packet)
    return { theirs, ours }
  })
  const told = (theirs: Transport.Connection) => Effect.gen(function*() {
    const said = JSON.parse(String(yield* theirs.receive))
    expect((yield* Effect.flip(theirs.receive)).reason).toBe("closed")
    return said
  })

  it.effect("says what it wants to play and who it is, and nothing is promised for that", () => Effect.gen(function*() {
    const { theirs, ours } = yield* saying(hello({ props: { song: "tide" }, pass: { token: "t" }, seats: [0, 2, 2] }))
    const caller = yield* Room.greet(ours)
    expect(caller).toMatchObject({ room: "club", game: "Club", props: { song: "tide" }, pass: { token: "t" }, seats: 2 })
    yield* caller.refuse("denied", "Not on Mondays")
    expect(yield* told(theirs)).toEqual({ _tag: "Refused", reason: "denied", detail: "Not on Mondays" })
  }))

  it.effect("is turned away when it speaks another protocol, and told so when it is only of another version", () => Effect.gen(function*() {
    for (const packet of ["hello", "{}", "null", hello({ seats: [-1] }), hello({ rules: 0 }), JSON.stringify({ match: "club", player: "0" })]) {
      const { theirs, ours } = yield* saying(packet)
      expect(yield* Effect.flip(Room.greet(ours))).toMatchObject({ _tag: "TransportFailure", reason: "protocol" })
      expect((yield* Effect.flip(theirs.receive)).reason).toBe("closed")
    }
    const { theirs, ours } = yield* saying(JSON.stringify({ _tag: "Greet", version: version + 1, something: "new" }))
    expect(yield* Effect.flip(Room.greet(ours))).toMatchObject({ reason: "protocol" })
    expect(yield* told(theirs)).toMatchObject({ reason: "version", detail: `Expected version ${version} of the protocol, not ${version + 1}` })
  }))

  it.effect("is told why it cannot be in this match, before it has a player there", () => Effect.gen(function*() {
    const { room } = yield* club()
    const cases: readonly (readonly [Said, object])[] = [
      [{ room: "pub" }, { reason: "closed", detail: "This is the room club, not pub" }],
      [{ game: "Chess" }, { reason: "game", detail: "Expected Club, not Chess" }],
      [{ view: true }, { reason: "game", detail: "Expected Club, not the view Club" }],
      [{ rules: 2 }, { reason: "version", detail: "Expected version 3 of Club, not 2" }]
    ]
    for (const [said, reason] of cases) {
      const { theirs, ours } = yield* saying(hello(said))
      expect(yield* Effect.flip(room.admit(yield* Room.greet(ours), { key: "ada" }))).toMatchObject({ _tag: "Refused", ...reason })
      expect(yield* told(theirs)).toMatchObject(reason)
    }
    yield* room.advance
    expect(yield* room.members).toEqual([])
  }))

  it.effect("holds nobody up when it does not take the answer", () => Effect.gen(function*() {
    const { theirs, ours } = yield* saying(hello())
    const caller = yield* Room.greet({ ...ours, send: () => Effect.never })
    const refused = yield* Effect.forkScoped(caller.refuse("denied"))
    yield* TestClock.adjust("1 second")
    yield* Fiber.join(refused)
    expect((yield* Effect.flip(theirs.receive)).reason).toBe("closed")
  }))

  it.effect("leaves no player behind when its link breaks before the match has started on it", () => Effect.gen(function*() {
    const { room, list, come, beat } = yield* club()
    const { ours } = yield* saying(hello({ seats: [0, 1, 2, 3] }))
    const broken = { ...ours, send: () => Effect.fail(new Transport.Failure({ reason: "io" })) }
    yield* room.admit(yield* Room.greet(broken))
    yield* come("ada")
    yield* beat(5)
    expect(yield* list).toEqual([expect.stringMatching(/^\d+:ada$/)])
  }))
})

describe("a caller that was let in", () => {
  it.effect("has a player for each seat, as many as the server allows", () => Effect.gen(function*() {
    const { come, beat, marks, list } = yield* club()
    const couch = yield* come("ada", [0, 1]), greedy = yield* come("bo", [0, 1, 2], { players: 1 }), watching = yield* come("cy", [0], { players: 0 })
    yield* beat(20)
    expect(yield* marks).toEqual({ "0": ["ada0"], "1": ["ada1"], "2": ["bo0"] })
    expect([mine(couch), mine(greedy), mine(watching)]).toEqual([{ 0: "0", 1: "1" }, { 0: "2" }, {}])
    expect(yield* list).toEqual(["0:ada", "1:ada", "2:bo"])
  }))

  it.effect("is refused while the match is full, or watches until there is a place", () => Effect.gen(function*() {
    const { room, come, beat, marks, machines } = yield* club()
    const first = yield* come("ada", [0, 1]), second = yield* come("bo", [0, 1])
    yield* beat(5)
    const [theirs, ours] = yield* Transport.pair()
    yield* theirs.send(hello())
    expect(yield* Effect.flip(room.admit(yield* Room.greet(ours), { key: "dee" }))).toMatchObject({ reason: "full" })
    expect(JSON.parse(String(yield* theirs.receive))).toMatchObject({ _tag: "Refused", reason: "full" })
    const patient = yield* come("cy", [0], { wait: true })
    yield* beat(20)
    expect(mine(patient)).toEqual({})
    first.client.play([1])
    yield* beat(20)
    expect(mine(patient)).toEqual({ 0: "4" })
    expect(yield* marks).toEqual({ "1": ["ada1"], "2": ["bo0"], "3": ["bo1"], "4": ["cy0"] })
    expect(machines).toHaveLength(3)
    expect(mine(second)).toEqual({ 0: "2", 1: "3" })
  }))

  it.effect("leaves with its link when it has no key", () => Effect.gen(function*() {
    const { room, come, beat, list } = yield* club({ grace: 10 }, { key: () => undefined })
    const first = yield* come("ada")
    yield* beat(10)
    expect(yield* list).toEqual(["0:"])
    yield* first.leave
    yield* beat(1)
    expect(yield* list).toEqual([])
    yield* come("ada")
    yield* beat(10)
    expect(yield* list).toEqual(["1:"])
    expect(yield* room.read(club => club.log)).toEqual(["+0", "-0", "+1"])
  }))
})

describe("a key", () => {
  it.effect("gets the same players back, who stood still meanwhile and were not here", () => Effect.gen(function*() {
    const { room, come, beat, list, walkers } = yield* club({ grace: 2 })
    const other = yield* come("bo"), first = yield* come("ada", [0, 1])
    yield* beat(30)
    yield* first.leave
    yield* beat(10)
    expect(yield* list).toEqual(["0:bo", "1:ada?", "2:ada?"])
    expect(other.client.session.confirmed.players.map(({ here }) => here)).toEqual([true, false, false])
    const before = yield* walkers
    // Two seconds are 120 beats, and ten have gone.
    yield* beat(105)
    expect((yield* walkers).slice(1)).toEqual(before.slice(1))
    const back = yield* come("ada", [0, 1])
    yield* beat(20)
    expect(mine(back)).toEqual({ 0: "1", 1: "2" })
    expect(yield* list).toEqual(["0:bo", "1:ada", "2:ada"])
    const now = yield* walkers
    expect(now[1]!.x).toBeGreaterThan(before[1]!.x)
    expect(now[1]!.signed).toEqual(["ada0"])
    expect(yield* room.read(club => club.log)).toEqual(["+0", "+1", "+2"])
    expect(back.client.session.confirmed.players).toEqual(other.client.session.confirmed.players)
  }))

  it.effect("gets new players once the grace is over", () => Effect.gen(function*() {
    const { room, come, beat, list } = yield* club({ grace: 0.5 })
    const first = yield* come("ada")
    yield* beat(5)
    yield* first.leave
    yield* beat(30)
    expect(yield* list).toEqual(["0:ada?"])
    yield* beat(1)
    expect(yield* list).toEqual([])
    const back = yield* come("ada")
    yield* beat(10)
    expect(mine(back)).toEqual({ 0: "1" })
    expect(yield* room.read(club => club.log)).toEqual(["+0", "-0", "+1"])
  }))

  it.effect("has no grace unless the room gives one", () => Effect.gen(function*() {
    const { come, beat, list } = yield* club()
    const first = yield* come("ada")
    yield* beat(5)
    yield* first.leave
    yield* beat(1)
    expect(yield* list).toEqual([])
  }))

  it.effect("belongs to its newest link, and the older one is told so", () => Effect.gen(function*() {
    const { come, beat, list, room } = yield* club({ grace: 5 })
    const first = yield* come("ada", [0, 1])
    yield* beat(20)
    // The machine lost its network, and the server has not noticed yet.
    const second = yield* come("ada", [0, 1])
    expect(yield* list).toEqual(["0:ada", "1:ada"])
    expect(yield* refusal(first)).toMatchObject({ _tag: "Refused", reason: "closed" })
    yield* Fiber.join(first.admitted)
    yield* first.leave
    yield* beat(20)
    expect(mine(second)).toEqual({ 0: "0", 1: "1" })
    expect(yield* list).toEqual(["0:ada", "1:ada"])
    expect(yield* room.read(club => club.log)).toEqual(["+0", "+1"])
  }))

  it.effect("finds its players by seat, then by their order, and lets the others go", () => Effect.gen(function*() {
    const { come, beat, list } = yield* club({ grace: 5 })
    const first = yield* come("ada", [0, 1])
    yield* beat(10)
    yield* first.leave
    const pads = yield* come("ada", [1, 2])
    yield* beat(10)
    expect(mine(pads)).toEqual({ 1: "1", 2: "0" })
    yield* pads.leave
    const phone = yield* come("ada", [0])
    yield* beat(10)
    expect(mine(phone)).toEqual({ 0: "1" })
    expect(yield* list).toEqual(["1:ada"])
    yield* phone.leave
    // Whoever comes back only to watch gives the place away.
    yield* come("ada", [])
    yield* beat(10)
    expect(yield* list).toEqual([])
  }))

  it.effect("keeps a place that nobody else can take", () => Effect.gen(function*() {
    const { room, come, beat } = yield* club({ grace: 5 })
    const first = yield* come("ada", [0, 1, 2, 3])
    yield* beat(5)
    yield* first.leave
    yield* beat(5)
    const [theirs, ours] = yield* Transport.pair()
    yield* theirs.send(hello())
    expect(yield* Effect.flip(room.admit(yield* Room.greet(ours), { key: "bo" }))).toMatchObject({ reason: "full" })
  }))

  it.effect("has the pause it has left, also as another player", () => Effect.gen(function*() {
    const { come, beat, room } = yield* club({ pause: { seconds: 1 } })
    let held = 0
    /** Beats in which no tick ran, out of so many. */
    const still = (beats: number) => Effect.gen(function*() {
      held = 0
      for (let i = 0; i < beats; i++) {
        const age = yield* room.read(club => club.age)
        yield* beat(1)
        if ((yield* room.read(club => club.age)) === age) held++
      }
      return held
    })
    const first = yield* come("ada")
    yield* beat(20)
    first.client.freeze(true)
    expect(yield* still(120)).toBeGreaterThan(40)
    yield* first.leave
    yield* beat(5)
    const back = yield* come("ada")
    yield* beat(10)
    expect(mine(back)).toEqual({ 0: "1" })
    back.client.freeze(true)
    expect(yield* still(60)).toBeLessThan(5)
  }))

  it.effect("can be let go, whether its link is there or not", () => Effect.gen(function*() {
    const { room, come, beat, list } = yield* club({ grace: 5 })
    const ada = yield* come("ada"), bo = yield* come("bo")
    yield* beat(5)
    yield* room.drop("ada")
    expect(yield* refusal(ada)).toMatchObject({ _tag: "Refused", reason: "denied" })
    yield* ada.leave
    yield* beat(1)
    expect(yield* list).toEqual(["1:bo"])
    yield* bo.leave
    yield* beat(1)
    expect(yield* list).toEqual(["1:bo?"])
    yield* room.drop("bo")
    yield* room.drop("nobody")
    yield* beat(1)
    expect(yield* list).toEqual([])
  }))
})

describe("players whom nobody took", () => {
  it.effect("fill the match, are taken over as they stand, and come back when people leave", () => Effect.gen(function*() {
    const { room, come, beat, list } = yield* club({ fill: 3 })
    yield* beat(5)
    expect(yield* list).toEqual(["0:?", "1:?", "2:?"])
    const ada = yield* come("ada", [0, 1])
    yield* beat(10)
    expect(mine(ada)).toEqual({ 0: "0", 1: "1" })
    expect(yield* list).toEqual(["0:ada", "1:ada", "2:?"])
    expect(yield* room.read(club => club.log)).toEqual(["+0", "+1", "+2"])
    const bo = yield* come("bo", [0, 1])
    yield* beat(10)
    expect(yield* list).toEqual(["0:ada", "1:ada", "2:bo", "3:bo"])
    yield* ada.leave
    yield* beat(5)
    // The slots are free again, and one of them is filled by somebody new.
    expect(yield* list).toEqual(["4:?", "2:bo", "3:bo"])
    yield* bo.leave
    yield* beat(5)
    expect(yield* list).toHaveLength(3)
  }))
})

describe("a place that is given away before anybody comes", () => {
  it.effect("waits for its key, whoever comes first", () => Effect.gen(function*() {
    const { come, beat, list } = yield* club({ grace: 1, reserve: ["ada", null, "bo", "ada"] })
    const bo = yield* come("bo"), cy = yield* come("cy")
    yield* beat(10)
    expect([mine(bo), mine(cy)]).toEqual([{ 0: "2" }, { 0: "4" }])
    // By slot, so somebody without a place of their own got the one that was free.
    expect(yield* list).toEqual(["0:ada?", "4:cy", "2:bo", "3:ada?"])
    const ada = yield* come("ada", [0, 1])
    yield* beat(5)
    expect(mine(ada)).toEqual({ 0: "0", 1: "3" })
  }))

  it.effect("is free for others after the grace, and a null is nobody's from the start", () => Effect.gen(function*() {
    const { room, come, beat, list } = yield* club({ grace: 0.5, reserve: [null, "ada", "bo"], fill: 1 })
    yield* beat(1)
    expect(yield* list).toEqual(["1:ada?", "2:bo?"])
    // Somebody who is not coming after all is let go like anybody else.
    yield* room.drop("bo")
    yield* beat(1)
    expect(yield* list).toEqual(["1:ada?"])
    yield* beat(40)
    expect(yield* list).toEqual(["3:?"])
    const ada = yield* come("ada")
    yield* beat(5)
    expect(mine(ada)).toEqual({ 0: "3" })
  }))

  it.effect("does nothing for a match that goes on from where it was saved", () => Effect.gen(function*() {
    const { room, come, beat } = yield* club({ grace: 1 })
    yield* come("ada")
    yield* beat(10)
    const later = yield* club({ grace: 1, reserve: ["bo", "cy"], resume: yield* room.save })
    yield* later.beat(1)
    expect(yield* later.list).toEqual(["0:ada?"])
  }))

  it.effect("has to be one of the game, and a key names somebody", () => Effect.gen(function*() {
    for (const reserve of [["a", "b", "c", "d", "e"], [""]]) {
      expect(Exit.isFailure(yield* Effect.exit(Room.open(ClubGame, { name: "club", reserve })))).toBe(true)
    }
  }))
})

describe("a room that was saved", () => {
  it.effect("goes on with everybody at their own player", () => Effect.gen(function*() {
    const { room, come, beat, walkers } = yield* club({ grace: 1, fill: 1 })
    const bo = yield* come("bo")
    yield* come("ada", [0, 1])
    yield* beat(20)
    yield* bo.leave
    yield* beat(20)
    const saved = yield* room.save, before = yield* walkers, age = yield* room.read(club => club.age)
    const later = yield* club({ grace: 1, fill: 1, resume: saved })
    expect(yield* later.room.read(club => club.age)).toBe(age)
    yield* later.beat(1)
    expect(yield* later.list).toEqual(["0:bo?", "1:ada?", "2:ada?"])
    const back = yield* later.come("ada", [0, 1]), fresh = yield* later.come("cy")
    yield* later.beat(20)
    expect(mine(back)).toEqual({ 0: "1", 1: "2" })
    // Somebody new has a number that nobody had in the match before it was saved.
    expect(mine(fresh)).toEqual({ 0: "3" })
    expect((yield* later.walkers)[1]!.x).toBeGreaterThan(before[1]!.x)
    // Nobody came back for this one.
    yield* later.beat(45)
    expect(yield* later.list).toEqual(["1:ada", "2:ada", "3:cy"])
  }))

  it.effect("keeps no more players without a key than it fills, and never calls two people the same", () => Effect.gen(function*() {
    const { room, come, beat } = yield* club({}, { key: name => name === "guest" ? undefined : name })
    const gone = yield* come("ada")
    yield* come("guest", [0, 1])
    yield* beat(10)
    yield* gone.leave
    const other = yield* come("bo")
    yield* beat(10)
    yield* other.leave
    yield* beat(10)
    const saved = yield* room.save
    expect(JSON.parse(saved).keys).toEqual([])
    const later = yield* club({ fill: 1, resume: saved })
    yield* later.beat(5)
    expect(yield* later.list).toEqual(["1:?"])
    const first = yield* later.come("cy"), second = yield* later.come("dee")
    yield* later.beat(5)
    expect([mine(first), mine(second)]).toEqual([{ 0: "1" }, { 0: "4" }])
  }))

  it.effect("refuses text that no room of this game wrote", () => Effect.gen(function*() {
    const { room, beat } = yield* club()
    yield* beat(3)
    const saved = JSON.parse(yield* room.save)
    for (const resume of ["", "{}", JSON.stringify({ ...saved, format: 0 }), JSON.stringify({ ...saved, checkpoint: "{}" }), saved.checkpoint]) {
      expect(yield* Effect.flip(Room.open(ClubGame, { name: "club", resume }))).toMatchObject({ _tag: "InvalidCheckpoint" })
    }
  }))
})

it.effect("does not go on with a match that was saved by other rules", () => Effect.gen(function*() {
  const Town = (version: number) => Node.simulation(Club, { input: [Pad], players: 4, accepts: [Sign, Whistle], emits: [Tenth], version })
  const resume = yield* Effect.scoped(Effect.flatMap(Room.open(Town(1), { name: "town" }), room => room.save))
  expect(yield* Effect.flip(Effect.scoped(Room.open(Town(2), { name: "town", resume })))).toMatchObject({
    _tag: "InvalidCheckpoint", message: "InvalidCheckpoint: expected version 2 of Club, found version 1"
  })
  yield* Effect.scoped(Room.open(Town(1), { name: "town", resume }))
}))

describe("a room", () => {
  it.effect("tells every link when it closes, and lets nobody in after that", () => Effect.gen(function*() {
    const { room, come, beat, close } = yield* club({ grace: 5 })
    const ada = yield* come("ada")
    yield* beat(5)
    yield* close
    yield* Fiber.join(ada.admitted)
    expect(yield* refusal(ada)).toMatchObject({ _tag: "Refused", reason: "closed", detail: "The match is over" })
    const [theirs, ours] = yield* Transport.pair()
    yield* theirs.send(hello())
    expect(yield* Effect.flip(room.admit(yield* Room.greet(ours)))).toMatchObject({ reason: "closed" })
  }))

  it.effect("ends when a policy fails, and says so to everybody", () => Effect.gen(function*() {
    const policy = Policy.onConfirmed(ClubGame, Tenth, () => Effect.fail("no service" as const))
    const room = yield* Room.open(ClubGame, { name: "club", policies: [policy] })
    const [theirs, ours] = yield* Transport.pair({ capacity: 512 })
    yield* theirs.send(hello())
    const admitted = yield* Effect.forkScoped(Effect.flatMap(Room.greet(ours), room.admit))
    yield* settle
    const client = yield* joinHost(ClubGame, theirs, { match: "club" })
    const clock = yield* Effect.forkScoped(Room.pace(room))
    yield* TestClock.adjust("1 second")
    expect(yield* Effect.flip(Fiber.join(clock))).toBe("no service")
    expect(yield* Effect.flip(room.advance)).toBe("no service")
    yield* Fiber.join(admitted)
    expect(yield* Effect.flip(client.settle)).toMatchObject({ _tag: "Refused", reason: "closed" })
  }))

  it.effect("runs at the rate of its game, tells it things, and records them without a key", () => Effect.gen(function*() {
    const { room, come, machines } = yield* club({ record: true })
    yield* come("ada")
    yield* Effect.forkScoped(Room.pace(room))
    yield* TestClock.adjust("500 millis")
    yield* room.tell(new Whistle({ by: "keeper" }))
    yield* TestClock.adjust("500 millis")
    // The last few ticks still wait for the frames of this machine, which sends none.
    expect(yield* room.read(club => club.age)).toBeGreaterThan(50)
    expect(yield* room.read(club => club.log)).toEqual(["+0", "!keeper"])
    const recording = Option.getOrThrow(yield* room.recording)
    expect(JSON.stringify(recording)).not.toContain("ada")
    yield* Replay.verify(ClubGame, recording)
    expect(machines).toHaveLength(1)
    expect(Option.isNone(yield* (yield* club()).room.recording)).toBe(true)
  }))

  it("refuses settings that make no sense", async () => {
    const opening = (options: Settings) => Effect.runPromise(Effect.scoped(Room.open(ClubGame, { name: "club", ...options })))
    await expect(opening({ fill: 5 })).rejects.toThrow("Club is for 4 players, not 5")
    await expect(opening({ fill: 0.5 })).rejects.toThrow("Expected `fill` to be a whole number of players")
    await expect(opening({ grace: -1 })).rejects.toThrow("Expected `grace` to be a number of seconds")
  })

  it.effect("refuses an admission that makes no sense", () => Effect.gen(function*() {
    const { room } = yield* club()
    const [theirs, ours] = yield* Transport.pair()
    yield* theirs.send(hello())
    const caller = yield* Room.greet(ours)
    for (const admission of [{ key: "" }, { players: -1 }, { players: 1.5 }]) {
      expect(Exit.isFailure(yield* Effect.exit(room.admit(caller, admission)))).toBe(true)
    }
    expect(Exit.hasDies(yield* Effect.exit(room.admit(caller, { key: "" })))).toBe(true)
  }))
})

// ---------------------------------------------------------------------------------------------------------------------
// The same from a page, which never says a word of the protocol itself.
// ---------------------------------------------------------------------------------------------------------------------

const ClubView = Replica.define({
  name: "ClubView", version: 2, input: Pad, shared: Schema.Array(Schema.String), owner: Schema.Array(Schema.String)
})
const shown = ClubView.project(ClubGame, {
  shared: commit => commit.read(club => club.log),
  owner: (commit, { member }) => commit.read(club => club.walkers).find(({ id }) => id === member)?.signed ?? []
})
class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", ClubGame, {
      at: Session.room("club", { pass: { token: "t" } }), props: { song: "tide" }
    })
    return { match }
  })
}) {}
class Stand extends Node.Service<Stand>()("Stand", {
  make: Effect.gen(function*() {
    return { match: yield* Session.watch("Match", shown, { at: Session.room("club") }) }
  })
}) {}
const screen = Browser.node(Screen, h => h.main()), stand = Browser.node(Stand, h => h.main())
const devices = Effect.provide(Input.layerSeats([{ controls: [PadKeys] }, { controls: [PadKeys] }]))

/** A server with one room, to which a page has a link. */
const server = <E, R>(room: Room.Room<E, R>, answer: (caller: Room.Caller) => Effect.Effect<void, Session.Refused>) => {
  const callers: Room.Caller[] = [], cuts: Effect.Effect<void>[] = []
  const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      cuts.push(there.close)
      yield* Effect.forkScoped(Effect.flatMap(Room.greet(there), caller => {
        callers.push(caller)
        return Effect.ignore(answer(caller))
      }))
      return here
    })
  }))
  const beat = (tick: Effect.Effect<void, unknown, Scope.Scope>, times = 12) => Effect.gen(function*() {
    for (let i = 0; i < times; i++) {
      yield* Effect.orDie(tick)
      yield* settle
      yield* Effect.orDie(room.advance as Effect.Effect<void, E>)
      yield* settle
    }
  })
  return { callers, layer, beat, cuts }
}

describe("a page in a room", () => {
  it.effect("is let in by what the library says for it", () => Effect.gen(function*() {
    const room = yield* Room.open(ClubGame, { name: "club", props: { song: "reef" }, maxPrediction: 20 })
    const { callers, layer, beat } = server(room, caller => room.admit(caller, { key: "ada" }))
    yield* Effect.gen(function*() {
      const story = yield* Story.run(screen).pipe(devices)
      yield* beat(story.tick())
      expect(callers).toMatchObject([{ room: "club", game: "Club", props: { song: "tide" }, pass: { token: "t" }, seats: 2 }])
      const { link, song, players } = yield* story.read(({ match }) =>
        Effect.all({ link: match.link, song: match.read(club => club.song), players: match.mine }))
      expect(link).toMatchObject({ status: "live", room: "club", member: "0" })
      // The props of the room count, and the page only wished for others.
      expect(song).toEqual(Option.some("reef"))
      expect(players).toEqual([{ seat: 0, player: { id: "0", slot: 0 } }, { seat: 1, player: { id: "1", slot: 1 } }])
    }).pipe(Effect.provide(layer))
  }))

  it.effect("has the reason in its link when it is refused or let go", () => Effect.gen(function*() {
    const room = yield* Room.open(ClubGame, { name: "club" })
    const denied = server(room, caller => caller.refuse("denied", "Not on Mondays"))
    yield* Effect.gen(function*() {
      const story = yield* Story.run(screen).pipe(devices)
      yield* denied.beat(story.tick())
      expect(yield* story.read(({ match }) => match.link)).toMatchObject({ status: "refused", reason: "denied", detail: "Not on Mondays" })
    }).pipe(Effect.provide(denied.layer))
    const kind = server(room, caller => room.admit(caller, { key: "ada" }))
    yield* Effect.gen(function*() {
      const story = yield* Story.run(screen).pipe(devices)
      yield* kind.beat(story.tick())
      yield* room.drop("ada")
      yield* kind.beat(story.tick())
      expect(yield* story.read(({ match }) => match.link)).toMatchObject({ status: "refused", reason: "denied" })
    }).pipe(Effect.provide(kind.layer))
  }))

  it.effect("sees what each of its players may see, and nothing of the game, when the room only shows it", () => Effect.gen(function*() {
    const room = yield* Room.open(ClubGame, { name: "club", shows: shown, grace: 5 })
    const { layer, beat, callers } = server(room, caller => room.admit(caller, { key: "ada" }))
    yield* Effect.gen(function*() {
      const views = yield* Effect.scoped(Effect.gen(function*() {
        const story = yield* Story.run(stand).pipe(devices)
        yield* beat(story.tick())
        return yield* story.read(({ match }) => match.views)
      }))
      expect(callers).toMatchObject([{ game: "ClubView", seats: 2 }])
      expect(views.map(({ player, shared }) => ({ player, shared }))).toEqual([
        { player: { id: "0", slot: 0 }, shared: ["+0", "+1"] }, { player: { id: "1", slot: 1 }, shared: ["+0", "+1"] }
      ])
      yield* room.advance
      expect((yield* room.members).map(({ here }) => here)).toEqual([false, false])
      // The same key sees the same players again.
      const story = yield* Story.run(stand).pipe(devices)
      yield* beat(story.tick())
      expect((yield* story.read(({ match }) => match.views)).map(({ player }) => player?.id)).toEqual(["0", "1"])
      yield* room.drop("ada")
      yield* beat(story.tick())
      expect(yield* story.read(({ match }) => match.link)).toMatchObject({ status: "refused", reason: "denied" })
      // A page that wants to run the game itself does not get it from this room.
      const nosy = yield* Story.run(screen).pipe(devices)
      yield* beat(nosy.tick())
      expect(yield* nosy.read(({ match }) => match.link)).toMatchObject({ status: "refused", reason: "game", detail: "Expected the view ClubView, not Club" })
    }).pipe(Effect.provide(layer))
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

/** People whose links break, who come back on other links and with other seats, or not at all. */
const riot = (seed: number) => Effect.gen(function*() {
  const random = generator(seed), wrong: string[] = []
  const grace = random.below(60), fill = random.below(4)
  const { room, come, beat, walkers, machines, list } = yield* club({ grace: grace / 60, fill })
  const people = ["a", "b", "c", "d", "e"]
  const some = () => [0, 1, 2].filter(() => random.next() < 0.5)
  let now = 0, returns = 0
  /** Whom somebody had when the link broke, and when that was. */
  const away = new Map<string, { readonly players: readonly string[]; readonly at: number }>()
  const has = (name: string) => machines.filter(machine => machine.name === name)
  const change = Effect.gen(function*() {
    now++
    for (const name of people) {
      const there = has(name)
      if (random.next() < (there.length === 0 ? 0.05 : 0.004)) {
        // Now and then the old link is still there when the new one comes.
        const seats = some()
        const machine = yield* come(name, seats, { wait: true }, {
          seed: seed * 97 + now, latency: 1 + random.below(4), jitter: random.below(2),
          upstream: { latency: 1 + random.below(4), jitter: 1, loss: 0.08, duplicate: 0.08, reorder: true }
        })
        const before = away.get(name)
        // The grace starts with the beat in which the link broke.
        const kept = there.length > 0 ? Object.values(mine(there[0]!)) : before && now - before.at <= grace ? before.players : []
        const mustHave = Math.min(kept.length, seats.length), got = Object.values(mine(machine))
        if (there.length === 0 && got.filter(player => kept.includes(player)).length < mustHave) {
          wrong.push(`${name} had ${kept}, came back with ${seats} and got ${got}`)
        }
        if (mustHave > 0) returns++
        away.delete(name)
        for (const old of there) yield* old.leave
      }
    }
    for (const machine of [...machines]) {
      if (random.next() < 0.01) {
        const players = (yield* room.members).filter(({ key, here }) => here && key === machine.name).map(({ id }) => id as string)
        away.set(machine.name, { players, at: now })
        yield* machine.leave
      } else if (random.next() < 0.02) machine.client.play(some())
    }
  })
  const check = Effect.gen(function*() {
    const members = yield* room.members
    if (members.length > 4) wrong.push("more players than places")
    if (now > 1 && members.length < fill) wrong.push(`${members.length} players and not ${fill}`)
    for (const { id, signed } of yield* walkers) {
      if (new Set(signed.map(mark => mark[0])).size > 1) wrong.push(`${id} was steered by ${signed}`)
      const owner = members.find(member => member.id === id)
      if (owner?.key && signed.some(mark => mark[0] !== owner.key)) wrong.push(`${id} is ${owner.key}'s and was steered by ${signed}`)
    }
  })
  yield* beat(500, Effect.andThen(change, check))
  for (const { link } of machines) link.shape({ latency: 1 })
  yield* beat(70)
  // Everybody who is away has been away for longer than the grace.
  const left = yield* list
  if (left.some(line => /:\w\?$/.test(line))) wrong.push(`${left} long after the last one left`)
  for (const { link } of machines) link.advance(10)
  yield* settle
  const { checkpoint } = JSON.parse(yield* room.save)
  for (const { name, client } of machines) {
    yield* Effect.orDie(client.settle)
    if (client.session.checkpoint() !== checkpoint) wrong.push(`${name} has another match`)
  }
  return { wrong: [...new Set(wrong)], returns, machines: machines.length }
}).pipe(Effect.scoped)

it.effect("keeps people and their players together, however often their links break", () => Effect.gen(function*() {
  const wrong: string[] = []
  let returns = 0, machines = 0
  for (let seed = 1; seed <= 6; seed++) {
    const outcome = yield* riot(seed)
    returns += outcome.returns
    machines += outcome.machines
    wrong.push(...outcome.wrong.map(what => `seed ${seed}: ${what}`))
  }
  expect(wrong).toEqual([])
  expect(returns).toBeGreaterThan(40)
  expect(machines).toBeGreaterThan(6)
}), 60_000)
