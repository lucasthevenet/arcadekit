/**
 * Games as trees of nodes. A session keeps such a tree as it keeps any other state, so every check here goes through the
 * program that sessions run: it plays on, goes back, starts from a checkpoint and corrects predictions.
 */
import { Context, Effect, Layer, Option, Random, Schema } from "effect"
import { expect, it } from "vitest"
import { Input, Message, Node, Node2D, Player, Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Property, Story, TestNetwork } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { load, save } from "../packages/arcadekit/src/internal/kernel/checkpoint.js"
import type { Game as AnyGame } from "../packages/arcadekit/src/internal/kernel/game.js"
import { type Program, program } from "../packages/arcadekit/src/internal/kernel/program.js"
import type { Input as Frames, State } from "../packages/arcadekit/src/internal/kernel/records.js"
import { Drive, Health, Match, Tanks, Wrecked } from "./fixtures/tanks/tanks.ts"
import { peer } from "./peers.ts"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"

const physics = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof Rapier2D.layer>>) =>
  Effect.runPromise(Effect.provide(effect, Rapier2D.layer) as Effect.Effect<A>)
const props = { crates: 3 }
const one = Player.Id.make("0"), two = Player.Id.make("1")

/** Two tanks that shoot at each other until somebody is out, with steering that keeps the solver busy. */
const duel = (ticks: number, roster = (_tick: number): readonly string[] => ["0", "1"]): readonly Frames[] =>
  Array.from({ length: ticks }, (_, tick) => ({
    players: present(roster(tick)),
    frames: Object.fromEntries(roster(tick).map((player, slot) => [player, {
      actions: {
        [Drive.Gas.id]: tick % 50 < 20 ? 0.6 : 0,
        [Drive.Steer.id]: Math.sin(tick / 9 + slot) > 0.8 ? 0.2 : 0,
        ...(tick % 17 === slot * 3 && { [Drive.Fire.id]: { held: true, pressed: true } })
      },
      groups: []
    }]))
  }))

/** Play from one commit, keeping every commit on the way. */
function play(game: Program, from: State, truth: readonly Frames[]) {
  const commits = [from]
  for (const input of truth) commits.push(game.tick(commits.at(-1)!, input))
  return commits
}
const open = (game: AnyGame<any>, services: Context.Context<never>, given: object = {}) =>
  program(game, { services, props: given })

it("plays a match: tanks join, shoot, get wrecked and the match counts it", () => physics(Effect.gen(function*() {
  const story = yield* Story.simulate(Tanks, { props, roster: [one, two] })
  story.tick()
  const match = story.state.game
  expect(match.read(root => Effect.map(root.tanks, tanks => tanks.map(tank => tank.player)))).toEqual(["0", "1"])
  expect(match.read(root => root.crates)).toHaveLength(3)
  for (let shot = 0; shot < 3; shot++) {
    story.press(one, Drive.Fire)
    story.tick(40)
  }
  const after = story.state.game
  expect(after.read(root => Effect.map(root.tanks, tanks => tanks.map(tank => tank.player)))).toEqual(["0"])
  expect(story.state.model).toEqual({ wrecks: 1 })
  expect(story.emitted.map(fact => fact.message)).toEqual([new Wrecked({ player: "1" })])
  // The view of an earlier tick still shows that tick.
  expect(match.read(root => root.tanks)).toHaveLength(2)
  expect(after.read(root => root.tanks)).toHaveLength(1)
})))

it("goes back to every tick and plays on the same way", () => physics(Effect.gen(function*() {
  const services = yield* Effect.context<never>()
  const game = open(Tanks, services, props), truth = duel(150)
  const commits = play(game, game.start([], 7), truth), saved = commits.map(commit => save(game, commit))
  expect(commits.at(-1)!.model).not.toEqual({ wrecks: 0 })
  for (let from = commits.length - 9; from >= 0; from--) {
    const again = play(game, commits[from]!, truth.slice(from, from + 8))
    expect(save(game, again.at(-1)!), `from tick ${from}`).toBe(saved[from + 8])
  }
  // Going back did not change what a kept commit says.
  expect(commits.map(commit => save(game, commit))).toEqual(saved)
})), 60_000)

it("starts from a checkpoint in another program and plays on the same way", () => physics(Effect.gen(function*() {
  const services = yield* Effect.context<never>()
  const game = open(Tanks, services, props), truth = duel(120)
  const commits = play(game, game.start([], 7), truth), last = save(game, commits.at(-1)!)
  for (let from = 0; from < truth.length; from += 13) {
    const other = open(Tanks, services, props), text = save(game, commits[from]!)
    const loaded = load(other, text)
    expect(save(other, loaded)).toBe(text)
    expect(save(other, play(other, loaded, truth.slice(from)).at(-1)!), `from tick ${from}`).toBe(last)
  }
})), 60_000)

it("corrects a peer that guessed what the others do", () => physics(Effect.gen(function*() {
  const services = yield* Effect.context<never>()
  // The second player leaves for a while, so the tank is made again too.
  const truth = duel(120, tick => tick > 50 && tick < 80 ? ["0"] : ["0", "1"])
  const game = open(Tanks, services, props)
  const end = save(game, play(game, game.start([], 7), truth).at(-1)!)
  const other = open(Tanks, services, props)
  const corrected = peer(other, other.start([], 7), truth, "1", 9)
  expect(corrected.mispredicted).toBeGreaterThan(0)
  expect(save(other, corrected.state)).toBe(end)
})), 60_000)

it("plays online: a client predicts, and ends where the authority is", () => physics(Effect.scoped(Effect.gen(function*() {
  const match = "tanks-1", wire = SessionHost.sessionProtocol({ game: "Match", signature: "tanks/1" })
  const link = yield* TestNetwork.pair({ latency: 3 })
  const plan = Session.online(Tanks, { room: match, seats: 2, props })
  const host = yield* Session.run(plan, { role: "authority", checkpointInterval: 10 })
  const guest = yield* Session.run(plan, { role: "client" })
  const truth = duel(200)
  let sent = 0, checked = 0
  for (let at = 1; at <= 200; at++) {
    const { "0": first, "1": second } = truth[at - 1]!.frames
    yield* link.client.send(wire.input(match, at, { "1": second! }))
    guest.line.submit(at, "1", second!)
    guest.line.advance()
    link.advance()
    for (const packet of yield* link.server.drain) {
      const { tick, frames } = wire.receiveInput(match, packet)
      for (const [player, frame] of Object.entries(frames)) host.line.submit(tick, player, frame)
    }
    host.line.enroll(at, present(["0", "1"]))
    yield* host.tick({ "0": first! })
    while (sent < host.confirmed.tick) {
      const { frames, players } = host.line.inputAt(++sent)!, hash = host.line.fingerprint(sent)
      yield* link.server.send(wire.commit(match, sent, { frames, players, ...(hash !== undefined && { hash }) }))
    }
    link.advance()
    for (const packet of yield* link.client.drain) {
      const commit = wire.receiveCommit(match, packet)
      if (commit.players) guest.line.enroll(commit.tick, commit.players)
      for (const [player, frame] of Object.entries(commit.frames)) guest.line.submit(commit.tick, player, frame)
      yield* guest.confirm(commit.tick)
      if (commit.hash === undefined) continue
      guest.line.verify(commit.tick, commit.hash)
      checked++
    }
  }
  expect(checked).toBeGreaterThan(10)
  expect(guest.progress().rollbacks).toBeGreaterThan(0)
  expect(guest.confirmed.tick).toBeGreaterThan(180)
  expect(guest.confirmed.model.wrecks).toBeGreaterThan(0)
}))), 60_000)

it("holds in generated play", () => physics(Effect.gen(function*() {
  yield* Property.check(Tanks, {
    props, maxTicks: 40, runs: 15, checkpointEvery: 7,
    invariant: ({ read }) => read(root => Effect.gen(function*() {
      for (const tank of yield* root.tanks) if ((yield* tank.health) <= 0) return false
      return (yield* root.crates).length <= 3
    }))
  })
})), 60_000)

// ---------------------------------------------------------------------------------------------------------------------

const only = <A, R>(name: string, make: () => Effect.Effect<A, never, R>) =>
  Node.implement(Node.Contract<{ readonly [name]: true }, A>()(name), { make })

it("runs parents before children, and children in the order they were added", () => Effect.runPromise(Effect.gen(function*() {
  const log: string[] = []
  const Leaf = Node.Service<{ readonly Leaf: true }>()("Leaf", {
    make: ({ name }: { readonly name: string }) => Node.process(Effect.sync(() => log.push(name)))
  })
  const Root = only("Root", Effect.fnUntraced(function*() {
    yield* Leaf.add("B", { name: "b" })
    yield* Node.process(Effect.sync(() => log.push("root")))
    yield* Leaf.add("A", { name: "a" })
  }))
  const story = yield* Story.simulate(Node.simulation(Root))
  story.tick(2)
  expect(log).toEqual(["root", "b", "a", "root", "b", "a"])
})))

it("carries children with the node above, wherever they are added", () => Effect.runPromise(Effect.gen(function*() {
  const Tip = only("Tip", Effect.fnUntraced(function*() {
    yield* Node2D.place({ x: 1, y: 0 })
    const at = yield* Node.state<Node2D.Pose>({ x: 0, y: 0, angle: 0 })
    yield* Node.process(Effect.flatMap(Node2D.pose, at.set))
    return at.get
  }))
  const Arm = only("Arm", Effect.fnUntraced(function*() {
    const place = yield* Node2D.place({ x: 2, y: 0 })
    yield* Node.process(place.update(pose => ({ ...pose, angle: pose.angle + Math.PI / 2 })))
    return yield* Tip.add("Tip")
  }))
  const Game = Node.simulation(Arm)
  const story = yield* Story.simulate(Game)
  const tip = () => story.read(tip => tip)
  story.tick()
  expect(tip().x).toBeCloseTo(2)
  expect(tip().y).toBeCloseTo(1)
  story.tick()
  expect(tip().x).toBeCloseTo(1)
})))

it("counts time in ticks of the match", () => Effect.runPromise(Effect.gen(function*() {
  const Clocks = only("Clocks", Effect.fnUntraced(function*() {
    const beats = yield* Node.state(0), once = yield* Node.state(0)
    yield* Node.every("100 millis", beats.update(n => n + 1))
    const bang = yield* Node.after("150 millis", once.update(n => n + 1))
    return Effect.all({ beats: beats.get, once: once.get, left: bang.left })
  }))
  const Game = Node.simulation(Clocks)
  const story = yield* Story.simulate(Game)
  const now = () => story.read(all => all)
  story.tick(5)
  expect(now()).toMatchObject({ beats: 0, once: 0 })
  story.tick()
  expect(now().beats).toBe(1)
  expect(now().left).toBeCloseTo(0.05)
  story.tick(18)
  expect(now()).toEqual({ beats: 4, once: 1, left: 0 })
})))

it("makes a node again just as it was made first", () => Effect.runPromise(Effect.gen(function*() {
  const Die = Node.Service<{ readonly Die: true }>()("Die", {
    make: Effect.fnUntraced(function*() {
      const luck = yield* Random.nextIntBetween(1, 1_000_000), me = yield* Node.self
      const rolls = yield* Node.state(0)
      yield* Node.every("50 millis", rolls.update(n => n + 1))
      yield* Node.after("400 millis", Node.free)
      return Effect.map(rolls.get, rolls => ({ luck, rolls, me: me.node }))
    })
  })
  const Table = only("Table", Effect.fnUntraced(function*() {
    const dice = yield* Node.group("Dice", Die)
    yield* dice.spawn()
    yield* Node.every("100 millis", dice.spawn())
    return Effect.flatMap(dice.all, Effect.all)
  }))
  const Game = Node.simulation(Table), game = open(Game, Context.empty())
  const truth = Array.from({ length: 60 }, () => ({ players: present([]), frames: {} }))
  const commits = play(game, game.start([], 3), truth)
  const seen = (commit: State) => (commit.game as unknown as Node.View<Effect.Effect<unknown>>).read(all => all)
  const all = commits.map(seen)
  // Far enough apart that every die is another one, so each has to be made again.
  for (const at of [3, 59, 30, 0, 45, 12, 60]) expect(seen(commits[at]!)).toEqual(all[at])
  expect(all[59]).not.toEqual(all[30])
  const loaded = load(open(Game, Context.empty()), save(game, commits[30]!))
  expect(seen(loaded)).toEqual(all[30])
})))

it("forgets who listened once they are gone, however often the game goes back", () => {
  const Guest = Node.Service<{ readonly Guest: true }>()("Guest", {
    make: Effect.fnUntraced(function*() {
      yield* Node.connect(Node.left, () => Effect.void)
      yield* Node.after("50 millis", Node.free)
    })
  })
  const Game = Node.simulation(only("Party", Effect.fnUntraced(function*() {
    const guests = yield* Node.group("Guests", Guest)
    yield* Node.process(guests.spawn())
  })))
  const game = open(Game, Context.empty()), quiet = { players: present([]), frames: {} }
  const commits = play(game, game.start([]), Array.from({ length: 60 }, () => quiet))
  for (let i = 0; i < 40; i++) game.tick(commits[i % 2 ? 10 : 50]!, quiet)
  const { tree } = commits.at(-1)!.game as unknown as { tree: { channel: (name: string) => { listeners: unknown[] } } }
  expect(tree.channel("left").listeners.length).toBeLessThan(5)
})

it("tells listeners in the order in which nodes joined, also after going back", () => {
  const log: number[] = []
  const Ear = Node.Service<{ readonly Ear: true }>()("Ear", {
    make: Effect.fnUntraced(function*({ stays }: { readonly stays: boolean }) {
      const { node } = yield* Node.self
      yield* Node.connect(Effect.map(Hall, hall => hall.bell), () => Effect.sync(() => log.push(node)))
      if (!stays) yield* Node.after("200 millis", Node.free)
    })
  })
  class Hall extends Node.Contract<Hall, { readonly bell: Node.Signal<void> }>()("Hall") {}
  const Game = Node.simulation(Node.implement(Hall, {
    make: Effect.fnUntraced(function*() {
      const bell = yield* Node.signal(), ears = yield* Node.group("Ears", Ear)
      yield* Node.after("100 millis", ears.spawn({ stays: true }))
      yield* Node.after("50 millis", ears.spawn({ stays: false }))
      yield* Node.every("200 millis", bell.emit())
      return { bell }
    })
  }))
  const game = open(Game, Context.empty()), quiet = { players: present([]), frames: {} }
  const commits = play(game, game.start([]), Array.from({ length: 24 }, () => quiet))
  const [first, second, ...later] = log.splice(0)
  expect(first).toBeLessThan(second!)
  expect(later).toEqual([second])
  // The one that joined first has gone by now, so it is made again and connects after the other.
  game.tick(commits[11]!, quiet)
  expect(log).toEqual([first, second])
})

it("ends a node and everything below it at once", () => Effect.runPromise(Effect.gen(function*() {
  const after: string[] = []
  const Fuse = only("Fuse", () => Node.process(Effect.sync(() => after.push("fuse"))))
  const Bomb = Node.Service<{ readonly Bomb: true }>()("Bomb", {
    make: Effect.fnUntraced(function*() {
      yield* Fuse.add("Fuse")
      const health = yield* Health.add("Health", { max: 1 })
      const heard = yield* Node.state(0)
      yield* Node.connect(health.died, () => Node.free)
      yield* Node.connect(health.died, () => heard.set(1))
      yield* Node.process(health.damage(1))
      yield* Node.process(Effect.sync(() => after.push("bomb")))
      return { me: yield* Node.self, heard: heard.get }
    })
  })
  const Look = Node.Service<{ readonly Look: true }>()("Look", {
    make: ({ look }: { readonly look: Effect.Effect<void, never, Node.Current> }) => Node.process(look)
  })
  const Field = only("Field", Effect.fnUntraced(function*() {
    const bombs = yield* Node.group("Bombs", Bomb), found = yield* Node.state<readonly boolean[]>([])
    const target = yield* Node.state<Node.Ref | null>(null)
    yield* Node.after("1 millis", Effect.flatMap(bombs.spawn(), bomb => target.set(bomb.me)))
    const look = Effect.gen(function*() {
      const ref = yield* target.get
      const health = ref ? yield* Node.part(ref, Health) : Option.none()
      yield* found.update(before => [...before, Option.isSome(health)])
    })
    // The bomb joins in tick 1 and processes in tick 2, where it ends between these two.
    yield* Node.process(look)
    yield* Look.add("Look", { look })
    return Effect.all({ found: found.get, left: Effect.map(bombs.all, it => it.length) })
  }))
  const Game = Node.simulation(Field)
  const story = yield* Story.simulate(Game)
  story.tick(3)
  expect(story.read(all => all)).toEqual({ found: [true, true, true, false, false, false], left: 0 })
  expect(after).toEqual([])
})))

// ---------------------------------------------------------------------------------------------------------------------

const Talk = Input.actions("Talk", { Say: Input.choice({ word: Schema.String }) })
class Verdict extends Message.authority("Verdict", { word: Schema.String }) {}

it("hears choices with their data, and the authority", () => Effect.runPromise(Effect.gen(function*() {
  const Voice = Node.Service<{ readonly Voice: true }>()("Voice", {
    make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
      const words = yield* Node.state<readonly string[]>([])
      yield* Node.connect(Node.pressed(Talk.Say, player), ({ word }) => words.update(all => [...all, word]))
      yield* Node.connect(Node.told(Verdict), ({ word }) => words.update(all => [...all, `judge: ${word}`]))
      return Effect.map(words.get, words => `${player}: ${words.join(", ")}`)
    })
  })
  const Court = only("Court", Effect.fnUntraced(function*() {
    const voices = yield* Node.group("Voices", Voice)
    yield* Node.connect(Node.joined, player => voices.spawn({ player }))
    return Effect.flatMap(voices.all, Effect.all)
  }))
  const Game = Node.simulation(Court, { input: [Talk], accepts: [Verdict] })
  const story = yield* Story.simulate(Game, { roster: [one, two] })
  story.raise(two, Talk.Say({ word: "aye" }))
  story.raise(one, Talk.Say({ word: "nay" }))
  story.tick()
  story.submit(new Verdict({ word: "hung" }))
  story.tick()
  expect(story.read(all => all)).toEqual(["0: nay, judge: hung", "1: aye, judge: hung"])
})))

const failing = (handler: Effect.Effect<unknown>) => Effect.runPromise(Effect.gen(function*() {
  const Bad = Node.Service<{ readonly Bad: true }>()("Bad", { make: () => Node.process(handler) })
  const story = yield* Story.simulate(Node.simulation(only("Game", () => Bad.add("Child"))))
  try {
    story.tick()
  } catch (error) {
    return String((error as Error).message)
  }
  return "nothing"
}))

it("makes a node without props from an Effect, anew each time", () => Effect.runPromise(Effect.gen(function*() {
  class Lamp extends Node.Service<Lamp>()("Lamp", {
    make: Effect.gen(function*() {
      const lit = yield* Node.state(0)
      yield* Node.process(lit.update(n => n + 1))
      return { lit: lit.get, reset: lit.set(0) }
    })
  }) {}
  class Street extends Node.Service<Street>()("Street", {
    make: Effect.gen(function*() {
      const near = yield* Lamp.add("Near"), far = yield* Lamp.add("Far")
      yield* Node.after("0.05 seconds", near.reset)
      return { lamps: Effect.all([near.lit, far.lit]) }
    })
  }) {}
  const Game = Node.simulation(Street)
  const story = yield* Story.simulate(Game)
  story.tick(4)
  expect(story.read(street => street.lamps)).toEqual([2, 4])
  const other = yield* Story.simulate(Game)
  other.tick()
  expect(other.read(street => street.lamps)).toEqual([1, 1])
  other.restore(story.checkpoint())
  expect(other.read(street => street.lamps)).toEqual([2, 4])
})))

it("names the node that fails", async () => {
  expect(await failing(Effect.die(new Error("no fuel")))).toBe("Game/Child: no fuel")
  expect(await failing(Effect.sleep("1 second"))).toMatch(/^Game\/Child: A node cannot wait/)
  expect(await failing(Effect.promise(() => Promise.resolve()))).toMatch(/^Game\/Child: A node cannot wait/)
  // A child tells the root, and there the root fails.
  const Bell = Node.Service<{ readonly Bell: true }>()("Bell", {
    make: Effect.fnUntraced(function*() {
      const rung = yield* Node.signal()
      yield* Node.process(rung.emit())
      return { rung }
    })
  })
  const story = await Effect.runPromise(Story.simulate(Node.simulation(only("Hall", Effect.fnUntraced(function*() {
    const bell = yield* Bell.add("Bell")
    yield* Node.connect(bell.rung, () => Effect.die(new Error("too loud")))
  })))))
  expect(() => story.tick()).toThrow(/^Hall: too loud$/)
})

it("finishes a long tick in one piece", () => Effect.runPromise(Effect.gen(function*() {
  const Busy = only("Busy", Effect.fnUntraced(function*() {
    const count = yield* Node.state(0), step = yield* Node.signal()
    yield* Node.connect(step, () => count.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      for (let i = 0; i < 20_000; i++) yield* step.emit()
      yield* Effect.yieldNow
      yield* count.update(n => n + 1)
    }))
    return count.get
  }))
  const Game = Node.simulation(Busy), story = yield* Story.simulate(Game)
  story.tick()
  expect(story.read(count => count)).toBe(20_001)
})))

it("says which functions a node had called when it fails", async () => {
  const broken = new Error("no armor")
  const damage = Effect.fn("Armor.damage")(function*() {
    yield* Effect.die(broken)
  })
  const hit = Effect.fn("Tank.hit")(function*() {
    yield* damage()
  })
  const story = await Effect.runPromise(Story.simulate(Node.simulation(only("Tank", () => Node.process(hit())))))
  const Hangar = Node.simulation(only("Hangar", hit))
  for (const [node, fail] of [
    ["Tank", async () => story.tick()], ["Hangar", () => Effect.runPromise(Story.simulate(Hangar))]
  ] as const) {
    const failed = await fail().then(() => undefined, (error: unknown) => error) as Session.NodeFailed
    const calls = failed.stack!.split("\n").filter(line => !line.includes("(definition)"))
    expect(calls[0]).toBe(`NodeFailed: ${node}: no armor`)
    expect(calls[1]).toMatch(/at Armor\.damage \(.*nodes\.test\.ts:\d+:\d+\)$/)
    expect(calls[2]).toMatch(/at Tank\.hit \(/)
    expect(failed.cause).toBe(broken)
  }
})

it("refuses what a node could not repeat, and what a view must not do", () => Effect.runPromise(Effect.gen(function*() {
  const Nosy = only("Nosy", () => Effect.asVoid(Node.players as Effect.Effect<unknown, never, never>))
  const nosy = yield* Effect.exit(Effect.suspend(() => Story.simulate(Node.simulation(Nosy))))
  expect(String(nosy)).toContain("While a node is made, it cannot look at the rest of the game")

  const Counter = only("Counter", Effect.fnUntraced(function*() {
    const count = yield* Node.state(0)
    return count
  }))
  const Game = Node.simulation(Counter)
  const story = yield* Story.simulate(Game)
  story.tick()
  const world = story.state.game
  expect(() => world.read(count => count.set(1))).toThrow("A view reads the game")
  expect(world.read(count => count.get)).toBe(0)

  const Pair = only("Pair", Effect.fnUntraced(function*() {
    yield* Counter.add("One")
    yield* Counter.add("One")
  }))
  expect(String(yield* Effect.exit(Effect.suspend(() => Story.simulate(Node.simulation(Pair)))))).toContain("two children named One")
})))

it("saves values JSON does not hold when they have a schema", () => Effect.runPromise(Effect.gen(function*() {
  const Bag = (schema: boolean) => only("Bag", Effect.fnUntraced(function*() {
    const item = yield* Node.state(Option.some(3), schema ? { schema: Schema.Option(Schema.Int) } : {})
    return item.get
  }))
  const Good = Node.simulation(Bag(true)), good = yield* Story.simulate(Good)
  good.restore(good.checkpoint())
  expect(good.read(item => item)).toEqual(Option.some(3))
  const bad = yield* Story.simulate(Node.simulation(Bag(false)))
  expect(() => bad.checkpoint()).toThrow("Give Node.state a `schema`")
})))

it("is typed by what a node is under", () => expect(Match.key).toBe("Match"))

it("a node knows the number of the tick, and the first is 1", () => Effect.runPromise(Effect.gen(function*() {
  class Counter extends Node.Service<Counter>()("Counter", {
    make: Effect.fnUntraced(function*() {
      const seen = yield* Node.state<readonly number[]>([])
      yield* Node.process(Effect.flatMap(Node.tick, tick => seen.update(ticks => [...ticks, tick])))
      return seen.get
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Counter))
  story.tick(3)
  expect(story.read(seen => seen)).toEqual([1, 2, 3])
})))

it("refuses a member that could not be saved when it spawns", () => Effect.runPromise(Effect.gen(function*() {
  class Balloon extends Node.Service<Balloon>()("Balloon", {
    make: ({ lift }: { readonly lift: Effect.Effect<number> }) => Effect.succeed({ lift })
  }) {}
  const grouped = only("Sky", () => Effect.flatMap(Node.state(1), at =>
    Effect.flatMap(Node.group("Balloons", Balloon), all => all.spawn({ lift: at.get }))))
  expect(String(yield* Effect.exit(Effect.suspend(() => Story.simulate(Node.simulation(grouped))))))
    .toContain('"lift" of Balloon is an Effect')
  // A child that is always there is made again by `make`, so it may be handed one.
  const child = yield* Story.simulate(Node.simulation(
    only("Sky", () => Effect.flatMap(Node.state(1), at => Balloon.add("One", { lift: at.get })))
  ))
  child.restore(child.checkpoint())
})))
