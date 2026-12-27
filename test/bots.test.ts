/** Bots: a node that works the controls of the player whose branch it is in, and players that nobody controls. */
import { Cause, Context, Effect, Exit, Random, Schema } from "effect"
import { assert, describe, it } from "@effect/vitest"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { load, save } from "../packages/arcadekit/src/internal/kernel/checkpoint.js"
import type { Game } from "../packages/arcadekit/src/internal/kernel/game.js"
import { type Member, present } from "../packages/arcadekit/src/internal/kernel/players.js"
import { program } from "../packages/arcadekit/src/internal/kernel/program.js"
import type { Probe, State } from "../packages/arcadekit/src/internal/kernel/records.js"
import { sessionTimeline } from "../packages/arcadekit/src/internal/kernel/timeline.js"
import { joinHost, many, openHost } from "./hosting.ts"

const Pad = Input.actions("Pad", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 4 }),
  Fire: Input.button([Input.key("KeyF")])
})
class Pick extends Message.player("Pad.Pick", { item: Schema.Int.check(Schema.isGreaterThan(0)) }) {}
const Horn = Input.actions("Horn", { Honk: Input.button([Input.key("KeyH")]) })

const steer = (value: number): Input.Frame => ({ actions: { [Pad.Steer.id]: value }, groups: [] })
const away = (id: string): Member => ({ id, here: false })
const player = (id: string) => id as Player.Id

function driven(game: Game<any, any>, players: readonly Member[]) {
  const run = program(game as never, { services: Context.empty() })
  let state = run.start(players, 1)
  const go = (who: readonly (string | Member)[], frames: Record<string, Input.Frame> = {}, probe?: Probe) =>
    state = run.tick(state, { players: who.map(one => typeof one === "string" ? { id: one, here: true } : one), frames }, probe)
  return { run, go, state: () => state, read: (what: (root: any) => any): any => state.game.read(what) }
}

/** What a car heard and read, whoever was at its controls. */
class Car extends Node.Contract<Car, {
  readonly id: Player.Id
  readonly x: Effect.Effect<number>
  readonly log: Effect.Effect<readonly string[]>
}>()("Car") {}
type Think = Effect.Effect<Input.Driven<typeof Pad> | undefined, never, any>
/** What a bot tells the game, where another one works the controls. */
interface Tells { readonly tells: Effect.Effect<readonly Pick[] | undefined, never, any> }
const tells = (tells: Tells["tells"]): Tells => ({ tells })

/** A game of cars with these bots in the branch of each, in this order. */
const cars = (...thinks: readonly (Think | Tells)[]) => {
  const bots = thinks.map((think, i) => class extends Node.Service<any>()(`Bot${i}`, {
    make: ("tells" in think ? Player.drive(think.tells) : Input.drive(Pad, think)) as Effect.Effect<void, never, never>
  }) {})
  const Scene = Node.implement(Car, {
    make: Effect.gen(function*() {
      const { id } = yield* Player.Me
      const x = yield* Node.state(0), log = yield* Node.state<readonly string[]>([])
      const say = (what: string) => log.update(all => [...all, what])
      for (const [i, bot] of bots.entries()) yield* bot.add(`Bot${i}`)
      yield* Node.connect(Input.pressed(Pad.Fire), () => say("fire"))
      yield* Node.connect(Node.told(Pick), ({ item }) => say(`pick ${item}`))
      yield* Node.connect(Input.pressed(Horn.Honk), () => say("honk"))
      yield* Node.process(Effect.gen(function*() {
        const { Steer, Fire } = yield* Input.read(Pad)
        yield* x.update(x => x + Steer)
        if (Fire) yield* say("held")
      }))
      return { id, x: x.get, log: log.get }
    })
  })
  class Track extends Node.Service<Track>()("Track", {
    make: Effect.gen(function*() {
      const cars = yield* Player.each("Cars", Scene)
      return { cars: Effect.flatMap(cars.all, Effect.forEach(car => Effect.all({ id: Effect.succeed(car.id), x: car.x, log: car.log }))) }
    })
  }) {}
  return Node.simulation(Track, { input: [Pad, Horn], accepts: [Pick] })
}
const all = (track: any) => track.cars
const unlessHere = (think: Think): Think => Effect.flatMap(Player.here, here => here ? Effect.succeed(undefined) : think)
/** Nothing but the state of the game says what it does. */
const byTick = <A>(what: (tick: number) => A) => Effect.map(Node.tick, what)

describe("a bot", () => {
  it("plays while nobody is at the controls, and lets go in the tick in which somebody is", () => {
    const { go, read } = driven(cars(unlessHere(Effect.succeed({ Steer: 1 }))), [away("a"), { id: "b", here: true }])
    // The branch is made in the first tick, so the bot has its first turn in the second one.
    go([away("a"), "b"]), go([away("a"), "b"]), go([away("a"), "b"], { b: steer(-1) })
    assert.deepEqual(read(all).map((car: any) => car.x), [2, -1])
    go(["a", "b"], { a: steer(-0.5) })
    assert.deepEqual(read(all).map((car: any) => car.x), [1.5, -1])
    go([away("a"), "b"])
    assert.deepEqual(read(all).map((car: any) => car.x), [2.5, -1])
  })

  it("presses a button when it goes down, also after a checkpoint, and not while it is held", () => {
    const game = cars(byTick(tick => ({ Fire: [3, 4, 5, 7].includes(tick) }))), { run, go, state, read } = driven(game, present(["a"]))
    for (let i = 0; i < 4; i++) go(["a"])
    const text = save(run, state())
    for (let i = 0; i < 4; i++) go(["a"])
    const log = ["fire", "held", "held", "held", "fire", "held"]
    assert.deepEqual(read(all)[0].log, log)
    const other = driven(game, present(["a"])).run
    let at = load(other, text)
    for (let i = 0; i < 4; i++) at = other.tick(at, { players: present(["a"]), frames: {} })
    assert.equal(save(other, at), save(run, state()))
  })

  it("tells the game what is in its list, in that order, and nothing with an empty one", () => {
    const bot = tells(byTick(tick => tick < 4 ? [new Pick({ item: tick }), new Pick({ item: 1 })] : []))
    const { go, read } = driven(cars(bot), present(["a"]))
    for (let i = 0; i < 6; i++) go(["a"], { a: Input.raise(Input.neutral, new Pick({ item: 9 })) })
    // The bot joined in the first tick, so what the player says there is the last that is theirs.
    assert.deepEqual(read(all)[0].log, ["pick 9", "pick 2", "pick 1", "pick 3", "pick 1"])
  })

  it("leaves what the player tells to them with undefined, and takes no control with a message", () => {
    const { go, read } = driven(cars(tells(byTick(tick => tick === 3 ? undefined : []))), present(["a"]))
    const busy = Input.raise(steer(1), Pad.Fire, new Pick({ item: 7 }))
    go(["a"])
    go(["a"], { a: busy }), go(["a"], { a: busy })
    assert.deepEqual(read(all)[0], { id: "a", x: 2, log: ["fire", "held", "fire", "pick 7", "held"] })
  })

  it("speaks for its player as the one that joined last, also with an empty list", () => {
    const first = tells(Effect.sync(() => [new Pick({ item: 1 })])), last = tells(byTick(tick => tick === 2 ? [] : tick === 3 ? [new Pick({ item: 2 })] : undefined))
    const { go, read } = driven(cars(first, last), present(["a"]))
    for (let i = 0; i < 4; i++) go(["a"])
    assert.deepEqual(read(all)[0].log, ["pick 2", "pick 1"])
  })

  it("takes the whole group and nothing else from the player, messages included", () => {
    const { go, read } = driven(cars(byTick(tick => tick === 3 ? undefined : {})), present(["a"]))
    const busy = Input.raise({
      actions: { [Pad.Steer.id]: 1 }, groups: [[Pad.Fire.id, Horn.Honk.id]]
    }, Pad.Fire, new Pick({ item: 7 }), Horn.Honk)
    go(["a"])
    go(["a"], { a: busy })
    assert.deepEqual(read(all)[0], { id: "a", x: 0, log: ["pick 7", "honk"] })
    go(["a"], { a: busy })
    assert.deepEqual(read(all)[0], { id: "a", x: 1, log: ["pick 7", "honk", "fire", "pick 7", "honk", "held"] })
  })

  it("moves an axis as far as a device could", () => {
    for (const [said, is] of [[7, 1], [-7, -1], [0.3, 0.25], [Number.NaN, 0]]) {
      const { go, read } = driven(cars(Effect.succeed({ Steer: said! })), present(["a"]))
      go(["a"]), go(["a"])
      assert.equal(read(all)[0].x, is)
    }
  })

  it("reads what the player does, so it can help", () => {
    const help: Think = Effect.map(Input.read(Pad), ({ Steer }) => ({ Steer: Steer / 2 }))
    // Each of them reads the devices, and not what another bot makes of them.
    const { go, read } = driven(cars(help, help), present(["a"]))
    go(["a"]), go(["a"], { a: steer(1) })
    assert.equal(read(all)[0].x, 0.5)
  })

  it("gives way to one that joined later, and presses when it has the button again", () => {
    const early = byTick(tick => ({ Fire: tick >= 2, Steer: 1 })), late = byTick(tick => tick === 3 || tick === 4 ? { Steer: -1 } : undefined)
    const { go, read } = driven(cars(early, late), present(["a"]))
    const seen = Array.from({ length: 6 }, () => (go(["a"]), read(all)[0]))
    assert.deepEqual(seen.map(({ x }) => x), [0, 1, 0, -1, 0, 1])
    assert.deepEqual(seen.at(-1).log, ["fire", "held", "fire", "held", "held"])
  })

  it("is stopped with its name when it says what its controls cannot", () => {
    const failure = (think: Think | Tells) => {
      const { go } = driven(cars(think), present(["a"]))
      go(["a"])
      try {
        go(["a"])
      } catch (error) {
        return error as Session.NodeFailed
      }
      throw new Error("Expected the bot to fail")
    }
    const typo = failure(Effect.succeed({ Stear: 1 } as {}))
    assert.equal(typo.node, "Track/Cars/#/Bot0")
    assert.include(String(typo.cause), "Stear")
    class Stray extends Message.player("Pad.Stray") {}
    const stray = failure(tells(Effect.sync(() => [new Stray() as never])))
    assert.equal(stray.node, "Track/Cars/#/Bot0")
    assert.match(String(stray.cause), /The bot sends Pad\.Stray, which the game does not list in accepts/)
  })

  it("is held back by what holds back its player", () => {
    class Panel extends Node.Service<Panel>()("Panel", { make: Player.anyone.capture([Pad]) }) {}
    class Bot extends Node.Service<Bot>()("Bot", { make: Input.drive(Pad, Effect.succeed({ Steer: 1, Fire: true })) }) {}
    class Boat extends Node.Service<Boat>()("Boat", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0), shots = yield* Node.state(0)
        yield* Bot.add("Bot")
        yield* Node.connect(Input.pressed(Pad.Fire), () => shots.update(n => n + 1))
        yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(x => x + Steer)))
        return { x: x.get, shots: shots.get }
      })
    }) {}
    class Lake extends Node.Service<Lake>()("Lake", {
      make: Effect.gen(function*() {
        const boats = yield* Player.each("Boats", Boat), panels = yield* Node.group("Panels", Panel)
        yield* panels.spawn()
        yield* Node.after("0.05 seconds", panels.free())
        return { boats: Effect.flatMap(boats.all, Effect.forEach(({ x, shots }) => Effect.all([x, shots]))) }
      })
    }) {}
    const { go, read } = driven(Node.simulation(Lake, { input: [Pad] }), present(["a"]))
    go(["a"]), go(["a"]), go(["a"])
    assert.deepEqual(read(lake => lake.boats), [[0, 0]])
    // It has held the button since the panel had it, so that press stays with the panel.
    go(["a"]), go(["a"])
    assert.deepEqual(read(lake => lake.boats), [[2, 0]])
  })

  it("is not held back by a key of its player that also does something else", () => {
    class Bell extends Node.Service<Bell>()("Bell", {
      make: Effect.andThen(Input.capture([Horn.Honk]), Node.connect(Input.pressed(Horn.Honk), () => Effect.void))
    }) {}
    class Bot extends Node.Service<Bot>()("Bot", { make: Input.drive(Pad, Effect.succeed({ Fire: true })) }) {}
    class Boat extends Node.Service<Boat>()("Boat", {
      make: Effect.gen(function*() {
        const shots = yield* Node.state(0)
        yield* Bell.add("Bell")
        yield* Bot.add("Bot")
        yield* Node.connect(Input.pressed(Pad.Fire), () => shots.update(n => n + 1))
        return { shots: shots.get }
      })
    }) {}
    const { go, read } = driven(Node.simulation(Boat, { input: [Pad, Horn], players: 1 }), present(["a"]))
    // One key of the player fires and honks, and the bell holds it back. The shot is of the bot.
    const key = Input.raise({ actions: {}, groups: [[Pad.Fire.id, Horn.Honk.id]] }, Pad.Fire, Horn.Honk)
    go(["a"], { a: key }), go(["a"], { a: key })
    assert.equal(read(boat => boat.shots), 1)
  })

  it("lets go when its node ends", () => {
    class Bot extends Node.Service<Bot>()("Bot", {
      make: Effect.gen(function*() {
        yield* Input.drive(Pad, Effect.succeed({ Steer: 1 }))
        yield* Node.after("0.05 seconds", Node.free)
      })
    }) {}
    class Solo extends Node.Service<Solo>()("Solo", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0)
        yield* Bot.add("Bot")
        yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(x => x + Steer)))
        return { x: x.get }
      })
    }) {}
    // All of a game for one player is theirs, so a bot needs no branch there. The root has it from the first tick on.
    const { go, read } = driven(Node.simulation(Solo, { input: [Pad], players: 1 }), present(["a"]))
    for (let i = 0; i < 6; i++) go(["a"], { a: steer(-1) })
    assert.equal(read(solo => solo.x), 3 - 3)
  })

  it("is not asked for a player who has left", () => {
    let asked = 0
    const { go, read } = driven(cars(Effect.sync(() => { asked++; return {} })), present(["a", "b"]))
    go(["a", "b"]), go(["a", "b"]), go(["b"])
    assert.equal(asked, 3)
    assert.deepEqual(read(all).map((car: any) => car.id), ["b"])
  })

  it("shows a tool what it presses", () => {
    const seen: unknown[] = [], { go } = driven(cars(tells(Effect.sync(() => [new Pick({ item: 2 })])), Effect.succeed({ Fire: true })), present(["a"]))
    go(["a"])
    go(["a"], { a: Input.raise(Input.neutral, new Pick({ item: 9 })) }, { input: (...one) => seen.push(one) })
    assert.deepEqual(seen, [["a", Pad.Fire.id, undefined], ["a", Pick.tag, new Pick({ item: 2 })]])
  })

  it("presses in the order of its group, whatever the devices say of buttons that are up", () => {
    const game = cars(tells(Effect.sync(() => [new Pick({ item: 2 })])), Effect.succeed({ Fire: true }))
    const [some, none] = [{ actions: { [Pick.tag]: [], [Pad.Fire.id]: { held: false, pressed: false } }, groups: [] }, Input.neutral].map(frame => {
      const { run, go, state, read } = driven(game, present(["a"]))
      go(["a"]), go(["a"], { a: frame })
      assert.deepEqual(read(all)[0].log, ["fire", "pick 2", "held"])
      return save(run, state())
    })
    // Two peers may hold these two for the same tick, because they say the same.
    assert.equal(some, none)
  })

  it("is no part of a page", () =>
    Effect.gen(function*() {
      class Page extends Node.Service<Page>()("Page", { make: Input.drive(Pad, Effect.succeed({})) as Effect.Effect<void> }) {}
      const exit = yield* Effect.exit(Story.run({ kind: Page } as never, {} as never))
      assert.include(String(exit), "a bot plays in a game")
    }).pipe(Effect.scoped, Effect.runPromise))
})

it("plays the same in any order of arrival and from any checkpoint", () => {
  /** What it does depends on its own memory, on chance and on where the car is. */
  class Bot extends Node.Service<Bot>()("Bot", {
    make: Effect.gen(function*() {
      const turns = yield* Node.state(0)
      yield* Input.drive(Pad, Effect.gen(function*() {
        if (yield* Player.here) return undefined
        const n = yield* turns.get, luck = yield* Random.next, x = yield* (yield* Car).x
        yield* turns.set(n + 1)
        return { Steer: luck - x / 10, Fire: n % 4 < 2 }
      }))
      yield* Player.drive(Effect.gen(function*() {
        if (yield* Player.here) return undefined
        return (yield* Random.next) > 0.7 ? [new Pick({ item: (yield* turns.get) + 1 })] : []
      }))
    })
  }) {}
  const Scene = Node.implement(Car, {
    make: Effect.gen(function*() {
      const { id } = yield* Player.Me
      const x = yield* Node.state(0), log = yield* Node.state<readonly string[]>([])
      yield* Bot.add("Bot")
      yield* Node.connect(Input.pressed(Pad.Fire), () => log.update(all => [...all, "fire"]))
      yield* Node.connect(Node.told(Pick), ({ item }) => log.update(all => [...all, `pick ${item}`]))
      yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(x => x + Steer)))
      return { id, x: x.get, log: log.get }
    })
  })
  class Track extends Node.Service<Track>()("Track", { make: Effect.asVoid(Player.each("Cars", Scene)) }) {}
  const game = Node.simulation(Track, { input: [Pad], accepts: [Pick] })
  const random = (seed: number) => {
    let state = seed >>> 0
    return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
  }
  let rolled = 0
  for (let seed = 1; seed <= 30; seed++) {
    const next = random(seed), ticks = 40
    const plan: { readonly players: readonly Member[]; readonly frames: Record<string, Input.Frame> }[] = []
    let players: readonly Member[] = [{ id: "a", here: true }, away("b")]
    for (let tick = 0; tick < ticks; tick++) {
      if (next() < 0.2) { const at = Math.floor(next() * 2); players = players.map((it, i) => i === at ? { ...it, here: !it.here } : it) }
      plan.push({ players, frames: Object.fromEntries(players.map(({ id }) => {
        const frame = steer(Math.round(next() * 8 - 4) / 4)
        return [id, next() < 0.3 ? Input.raise(frame, Pad.Fire) : frame]
      })) })
    }
    const clean = driven(game, []).run, start = present(["a", "b"])
    let state: State = clean.start(start, seed)
    const saves = [save(clean, state)]
    for (const input of plan) saves.push(save(clean, state = clean.tick(state, input)))

    const own = driven(game, []).run
    const line = sessionTimeline(own, own.start(start, seed), {
      onConfirmed: ({ tick, state }) => assert.equal(save(own, state), saves[tick], `seed ${seed}, tick ${tick}`)
    })
    let late: { readonly at: number; readonly run: () => void }[] = []
    for (let tick = 1; tick <= ticks; tick++) {
      const { players, frames } = plan[tick - 1]!, after = () => tick + Math.floor(next() * 6)
      late.push({ at: after(), run: () => line.enroll(tick, players) })
      for (const { id } of players) late.push({ at: after(), run: () => line.submit(tick, id, frames[id]!) })
      for (const one of late) if (one.at <= tick) one.run()
      late = late.filter(it => it.at > tick)
      line.advance()
      if (tick > 7) line.settle(tick - 7)
    }
    for (const one of late) one.run()
    line.settle(ticks)
    rolled += line.progress().rollbacks
    for (const from of [5, 21, 33]) {
      const other = driven(game, []).run
      let at = load(other, saves[from]!)
      for (const input of plan.slice(from)) at = other.tick(at, input)
      assert.equal(save(other, at), saves[ticks], `seed ${seed}, from tick ${from}`)
    }
  }
  assert.isAbove(rolled, 200)
})

describe("players that nobody controls", () => {
  const RaceGame = cars(unlessHere(Effect.succeed({ Steer: 1 })))
  type Run = Session.Running<never, never, any>
  const who = (game: Run) => game.state.players.map(({ id, here }) => `${id}${here ? "" : " away"}`)

  it.effect("fill a match of this machine, until a seat takes one over", () => Effect.gen(function*() {
    const game = yield* Session.run(RaceGame, { fill: 3 }) as Effect.Effect<Run>
    const go = (frames: Record<string, Input.Frame>) => Effect.scoped(game.tick(frames))
    const xs = () => game.state.game.read(all).map((car: any) => car.x)
    // A frame for somebody who has no seat says nothing.
    yield* go({}), yield* go({ "0": steer(-1), "1": Input.raise(steer(-1), Horn.Honk) })
    assert.deepEqual(who(game), ["0", "1 away", "2 away"])
    assert.deepEqual(xs(), [-1, 1, 1])
    assert.deepEqual(game.state.game.read(all)[1].log, [])
    game.seat(2)
    game.press("2", Horn.Honk)
    yield* go({ "1": steer(-0.5) })
    assert.deepEqual(who(game), ["0", "1", "2 away"])
    assert.deepEqual(xs(), [-1, 0.5, 2])
    assert.deepEqual(game.state.game.read(all)[2].log, [])
    game.seat(0)
    yield* go({ "0": steer(-1) })
    assert.deepEqual(who(game), ["0 away", "1 away", "2 away"])
    assert.deepEqual(xs(), [0, 1.5, 3])
    game.seat(4)
    yield* go({})
    assert.deepEqual(who(game), ["0", "1", "2", "3"])
  }))

  it.effect("are counted with the people", () => Effect.gen(function*() {
    const Two = Node.simulation(Node.implement(Node.Contract<{ readonly Two: true }, void>()("Two"), { make: Effect.void }), { players: 2 })
    const refused = (options: Session.RunOptions) =>
      Effect.map(Effect.exit(Session.run(Two, options)), exit => Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : "")
    assert.equal((yield* Session.run(Two, { people: 0, fill: 2 })).plan.fill, 2)
    assert.include(yield* refused({ people: 0 }), "at least one seat")
    assert.include(yield* refused({ fill: 3 }), "is for 2 players, not 3")
    assert.include(yield* refused({ fill: -1 }), "whole number")
    assert.include(yield* refused({ fill: 1.5 }), "whole number")
  }))

  it.effect("fill a story beside those it names", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RaceGame, { roster: [player("ada"), player("2")], fill: 4 }) as Effect.Effect<any>
    const who = () => story.state.players.map(({ id, slot, here }: any) => [id, slot, here])
    story.tick(2)
    assert.deepEqual(who(), [["ada", 0, true], ["2", 1, true], ["3", 2, false], ["4", 3, false]])
    assert.deepEqual(story.read(all).map((car: any) => car.x), [0, 0, 1, 1])
    // Somebody sits down at one of them, and it stays where it is.
    story.roster([player("ada"), player("2"), player("3")])
    story.tick()
    assert.deepEqual(who(), [["ada", 0, true], ["2", 1, true], ["3", 2, true], ["4", 3, false]])
    assert.deepEqual(story.read(all).map((car: any) => car.x), [0, 0, 1, 2])
  }))

  it.effect("are played again by a replay, which holds nothing of the bot", () => Effect.gen(function*() {
    const game = yield* Session.run(RaceGame, { fill: 2, record: true }) as Effect.Effect<Run>
    for (let i = 0; i < 5; i++) yield* Effect.scoped(game.tick({ "0": steer(-1) }))
    const recording = game.recording()!
    assert.notInclude(JSON.stringify(recording.ticks), "\"1\":{\"actions\":{\"Pad")
    const again = yield* Replay.verify(RaceGame as never, recording) as Effect.Effect<any>
    assert.equal(again.tick, 5)
  }))

  class Hud extends Node.Service<Hud>()("Hud", { make: Effect.map(Player.Me, ({ id }) => ({ id })) }) {}
  it.effect("get no part of the page", () => Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const seats = yield* Node.state([Seat.first])
        const match = yield* Session.add("Match", RaceGame, { at: Session.here({ fill: 3 }), playing: seats.get })
        const huds = yield* Seat.each("Huds", Hud, { in: match })
        yield* Node.connect(Seat.anyone.pressed(Pad.Fire), ({ by }) => seats.set(by === 0 ? [Seat.first, Seat.Id.make(1)] : []))
        return { match, huds: Effect.map(huds.all, all => all.map(({ id }) => id)) }
      })
    }) {}
    const story = yield* Story.run({ kind: Page } as never, { seats: 2, input: [RaceGame] } as never) as unknown as Effect.Effect<Story.Local<any>>
    const look = () => story.read(page => Effect.all({
      huds: page.huds, players: page.match.players, seats: page.match.mine, link: page.match.link
    } as Record<string, Effect.Effect<any>>))
    yield* story.tick(3)
    const now = Effect.map(look(), ({ huds, players, seats, link }) => [huds, players.map(({ id }: Player.Info) => id), seats.length, link.member])
    assert.deepEqual(yield* now, [["0"], ["0", "1", "2"], 1, "0"])
    yield* story.press(0, Pad.Fire)
    assert.deepEqual(yield* now, [["0", "1"], ["0", "1", "2"], 2, "0"])
    yield* story.press(1, Pad.Fire)
    assert.deepEqual(yield* now, [[], ["0", "1", "2"], 0, null])
  }).pipe(Effect.scoped) as Effect.Effect<void>)

  it.effect("hold the places of a room until somebody comes, on every machine", () => Effect.gen(function*() {
    const host = yield* openHost(many(RaceGame, { room: "bay", seats: 2 }))
    const xs = (state: any) => state.game.read(all).map((car: any) => car.x)
    for (let i = 0; i < 20; i++) yield* host.advance()
    assert.deepEqual(host.session.confirmed.players.map(({ here }) => here), [false, false])
    const [mine, theirs] = yield* Transport.pair()
    yield* host.serve("0", theirs)
    const client = yield* joinHost(RaceGame, mine, { match: "bay" })
    const before = xs(host.session.confirmed)
    assert.isAbove(before[0], 0)
    for (let i = 0; i < 30; i++) {
      yield* client.advance(steer(-1))
      yield* host.advance()
    }
    // The link has given everything to the client once both sides have had their turn.
    for (let i = 0; i < 5; i++) yield* Effect.yieldNow
    yield* client.settle
    assert.equal(client.session.confirmed.tick, host.session.confirmed.tick)
    assert.equal(client.session.checkpoint(), host.session.checkpoint())
    const [first, second] = xs(client.session.confirmed)
    assert.isBelow(first, before[0])
    assert.isAbove(second, before[1])
  }).pipe(Effect.scoped) as Effect.Effect<void>)
})
