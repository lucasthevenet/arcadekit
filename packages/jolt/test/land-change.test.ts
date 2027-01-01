/** Land that a match changes while it runs, on the real solver. */
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Replay } from "arcadekit/replay"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { present } from "../../arcadekit/dist/internal/kernel/players.js"
import { Tile } from "../../arcadekit/dist/land/tile.js"
import { many, shared } from "../../arcadekit/test/hosting.ts"

const run = (test: Effect.Effect<void, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.scoped, Effect.provide(Jolt3D.layer)) as Effect.Effect<void>)
const key = "~arcadekit/Geometry", down = { x: 0, y: -1, z: 0 }

/** Take this much away in the middle of a circle, and less towards its edge. Less than nothing makes a hill. */
class Dig extends Message.authority("Dig", { x: Schema.Finite, z: Schema.Finite, radius: Schema.Finite, depth: Schema.Finite }) {}
/** Make the ground in a circle as high as it was at first. */
class Fill extends Message.authority("Fill", { x: Schema.Finite, z: Schema.Finite, radius: Schema.Finite }) {}
class Sections extends Message.authority("Sections", { count: Schema.Int }) {}

const dig = ({ x, z, radius, depth }: Pick<Dig, "x" | "z" | "radius" | "depth">) =>
  Land.change({ x, z, radius }, (now, { distance }) => now === undefined ? now : now - depth * (1 - distance / radius))
/** Hills in the west and a plain in the east. */
const height = (x: number, z: number) => x < 0 ? Noise.simplex(7, { size: 40, octaves: 2 }, x, z) * Math.min(1, -x / 40) : 0
const none = -99, heightAt = (x: number, z: number) => Effect.map(Land.at(x, z), place => place._tag === "Ground" ? place.height : none)

class Crate extends Node.Service<Crate>()("Crate", {
  make: ({ x, z }: { readonly x: number; readonly z: number }) =>
    Body3D.make(Body.dynamic({ shape: Shape.box(1, 1, 1), friction: 0.9 }), { x, y: height(x, z) + 0.6, z })
}) {}
class Shell extends Node.Service<Shell>()("Shell", {
  make: ({ y }: { readonly y: number }) => Body3D.make(Body.dynamic({ shape: Shape.sphere(0.3), ccd: true }), { x: 40, y, z: 3 })
}) {}
class Section extends Node.Service<Section>()("Section", {
  // Each match makes its land anew, so two of them share nothing, as two machines do.
  make: () => Land.add("Land", Land.make({ width: 64, depth: 128, at: { x: 32, z: 0 }, height }))
}) {}

/** A land that is always there, and one beside it that comes and goes. */
class Field extends Node.Service<Field>()("Field", {
  make: Effect.fnUntraced(function*({ crates = [], shell: y = 1e6 }: { readonly crates?: readonly (readonly [x: number, z: number])[]; readonly shell?: number }) {
    yield* Land.add("West", Land.make({ width: 128, depth: 128, at: { x: -64, z: 0 }, height }))
    const sections = yield* Node.group("Sections", Section), all = yield* Node.group("Crates", Crate), shell = yield* Shell.add("Shell", { y })
    const hits = yield* Node.state(0), seen = yield* Node.state<readonly number[]>([])
    yield* sections.spawn()
    for (const [x, z] of crates) yield* all.spawn({ x, z })
    yield* Node.connect(Node.told(Dig), what => Effect.gen(function*() {
      yield* dig(what)
      const hit = yield* Body3D.raycast({ x: what.x, y: 50, z: what.z }, down, 99)
      yield* seen.set([yield* heightAt(what.x, what.z), Option.match(hit, { onNone: () => none, onSome: ({ point }) => point.y })])
    }))
    yield* Node.connect(Node.told(Fill), ({ x, z, radius }) => Land.change({ x, z, radius }, (_, at) => height(at.x, at.z)))
    yield* Node.connect(Node.told(Sections), ({ count }) => Effect.gen(function*() {
      yield* sections.free()
      if (count > 0) yield* sections.spawn()
    }))
    // The solver tells of a hit when its step is over, so the bodies stood on other land than the match has now.
    yield* Node.connect(shell.entered, () => Effect.gen(function*() {
      const { x, z } = yield* shell.pose.get, count = (yield* hits.get) + 1
      yield* hits.set(count)
      if (count <= 3) yield* dig({ x, z, radius: 5, depth: 2 })
      if (count === 3) yield* sections.free()
    }))
    return {
      hits: hits.get, seen: seen.get,
      crates: Effect.flatMap(all.all, all => Effect.forEach(all, ({ pose }) => pose.get))
    }
  })
}) {}
const FieldGame = Node.simulation(Field, { accepts: [Dig, Fill, Sections] })

/** The tiles that a save brings along. */
const brought = (save: string): readonly string[] => Object.keys(JSON.parse(save).geometry ?? {})
interface Written { readonly from: string; readonly at: readonly number[]; readonly [key]: readonly string[] }
/** What a save says of each land that has changed. */
const changes = (save: string) => {
  const found: Written[] = []
  JSON.stringify(JSON.parse(save), (_, value) => {
    if (typeof value?.from === "string" && Array.isArray(value.at)) found.push(value)
    return value
  })
  return found
}

it("wakes what lies on the ground that changes, and nothing beside it", () => run(Effect.gen(function*() {
  const live = yield* Session.run(FieldGame, { props: { crates: [[14, 0], [22.5, 0], [30, 0]] } })
  const crates = () => live.read(field => field.crates), ticks = (count: number) => Effect.repeat(live.tick(), { times: count - 1 })
  yield* ticks(200)
  const slept = crates()
  live.submit(new Dig({ x: 14, z: 0, radius: 4, depth: 3 }))
  live.submit(new Dig({ x: 23, z: 0, radius: 3, depth: -0.4 }))
  yield* ticks(200)
  const [over, rim, beside] = crates(), under = live.read(() => heightAt(rim!.x, rim!.z))
  expect(over!.y).toBeLessThan(-1)
  // The ground came up under it, and it is on that and not in it.
  expect(under).toBeGreaterThan(0.2)
  expect(rim!.y - under).toBeGreaterThan(0.45)
  expect(rim!.y - under).toBeLessThan(0.7)
  expect(beside).toEqual(slept[2])
})))

it("gives `Land.at` the new ground at once, and rays from the next tick on, also over the border of two lands", () => run(Effect.gen(function*() {
  const live = yield* Session.run(FieldGame)
  yield* live.tick()
  /** How many places are deeper than at first, once a ray meets the ground everywhere that `Land.at` says. */
  const deep = () => {
    let worst = 0, count = 0
    for (let i = 0; i < 400; i++) {
      const [x, z] = i % 2 ? [-9.9 + i * 0.05, -5.7 + i * 37 % 17] : [31.05 + i % 40 * 0.3, 31.05 + i * 0.03], ground = live.read(() => heightAt(x, z))
      const hit = Option.getOrThrow(live.read(() => Body3D.raycast({ x, y: 50, z }, down, 99)))
      worst = Math.max(worst, Math.abs(hit.point.y - ground))
      if (ground < height(x, z) - 0.5) count++
    }
    expect(worst).toBeLessThan(0.0005)
    return count
  }
  // The solver makes the ground for a ray, so it has that of before in all these places.
  expect(deep()).toBe(0)
  // The first corners of this crater are the first of a tile, and are the border of the tile before it as well.
  live.submit(new Dig({ x: 38, z: 38, radius: 6.2, depth: 9 }))
  live.submit(new Dig({ x: 0, z: 3, radius: 9, depth: 4 }))
  yield* live.tick()
  expect(live.read(field => field.seen)).toEqual([-4, expect.closeTo(0, 4)])
  expect(deep()).toBeGreaterThan(100)
  // Beside all land there is nothing to change.
  const lands = changes(live.checkpoint())
  live.submit(new Dig({ x: 500, z: 0, radius: 9, depth: 4 }))
  yield* live.tick()
  expect(changes(live.checkpoint())).toEqual(lands)
})))

it("writes the land that `make` gave again when all of it is as it was", () => run(Effect.gen(function*() {
  const live = yield* Session.run(FieldGame)
  // The land in the west has five tiles in a row, and the one in the east has three.
  live.submit(new Dig({ x: 0, z: 3, radius: 9, depth: 4 }))
  yield* live.tick()
  const [west, east] = changes(live.checkpoint())
  expect([west!.at, east!.at]).toEqual([[8, 9, 13, 14], [3, 6]])
  expect(brought(live.checkpoint())).toEqual([...west![key], ...east![key]].toSorted())
  live.submit(new Fill({ x: 0, z: 0, radius: 20 }))
  yield* live.tick()
  expect(changes(live.checkpoint())).toEqual([])
  expect(brought(live.checkpoint())).toEqual([])
})))

it("goes on the same way from every save, which has the tiles that changed and no other", () => run(Effect.gen(function*() {
  const props = { crates: [[38, 3], [41.5, 1], [44, 5], [-20, 4], [20, -20]], shell: 20 } as const, last = 260
  const live = yield* Session.run(FieldGame, { props, record: true, checkpointInterval: 40 }), saves = [live.checkpoint()], hits: number[] = [0]
  for (let tick = 1; tick <= last; tick++) {
    if (tick === 20) live.submit(new Dig({ x: -20, z: 5, radius: 4, depth: 2 }))
    if (tick === 30) live.submit(new Dig({ x: 12, z: 0, radius: 6, depth: -1 }))
    if (tick === 230) live.submit(new Sections({ count: 1 }))
    yield* live.tick()
    saves.push(live.checkpoint())
    hits.push(live.read(field => field.hits))
  }
  const [first, second, third] = [1, 2, 3].map(count => hits.indexOf(count)) as [number, number, number]
  expect(first).toBeGreaterThan(30)
  expect(second).toBeGreaterThan(first)
  expect(third).toBeGreaterThan(second)
  expect(third).toBeLessThan(230)
  // In the tick of the second hit the bodies stood on what the first one left, so the save has two tiles twice. The land
  // that the third one frees is written whole for that tick, and its flat tiles have four names.
  expect([19, 20, 30, first, second, second + 1, third, third + 1].map(tick => brought(saves[tick]!).length)).toEqual([0, 1, 3, 5, 7, 5, 9, 1])
  // The heights are nowhere but in the table.
  for (const save of saves) expect(JSON.stringify({ ...JSON.parse(save), geometry: null }).length).toBeLessThan(12_000)
  for (const at of [19, 20, 21, 30, 31, first - 1, first, first + 1, second - 1, second, second + 1, third - 1, third, third + 1, 229, 230, 231]) {
    const again = yield* Session.run(FieldGame, { props, resume: saves[at]! })
    expect(again.checkpoint() === saves[at], `the save of tick ${at}`).toBe(true)
    for (let tick = at + 1; tick <= last; tick++) {
      if (tick === 20) again.submit(new Dig({ x: -20, z: 5, radius: 4, depth: 2 }))
      if (tick === 30) again.submit(new Dig({ x: 12, z: 0, radius: 6, depth: -1 }))
      if (tick === 230) again.submit(new Sections({ count: 1 }))
      yield* again.tick()
    }
    expect(again.checkpoint() === saves[last], `on from tick ${at}`).toBe(true)
  }
  const text = Replay.encode(live.recording()!), tape = yield* Replay.decode(text)
  for (const at of [first, second, third, last]) for (const seek of [false, true]) {
    const there = yield* Replay.run(FieldGame, tape, { at, seek })
    expect(there.diverged).toEqual([])
    expect(there.checkpoint === saves[at], `tick ${at} of the recording`).toBe(true)
  }
  // Without a tile that it names, a match does not go on with other ground there.
  const [name] = brought(saves[last]!), { [name!]: _, ...others } = tape.geometry!
  const lacks = yield* Effect.flip(Replay.run(FieldGame, { ...tape, geometry: others }, { at: last, seek: true }))
  expect(String((lacks as Replay.InvalidReplay).cause)).toContain(`The geometry ${name} is missing`)
})))

it("starts from its first ground when its node comes again", () => run(Effect.gen(function*() {
  const live = yield* Session.run(FieldGame), at = () => live.read(() => Effect.all([heightAt(-30, 0), heightAt(30, 0)]))
  yield* live.tick()
  const [west] = at()
  for (const [submit, east] of [
    [new Dig({ x: 30, z: 0, radius: 5, depth: 3 }), -3], [new Sections({ count: 0 }), none], [new Sections({ count: 1 }), 0],
    [new Dig({ x: 30, z: 0, radius: 5, depth: 1 }), -1]
  ] as const) {
    live.submit(submit)
    yield* live.tick()
    expect(at()).toEqual([west, east])
    expect(changes(live.checkpoint())).toHaveLength(east === -3 || east === -1 ? 1 : 0)
  }
})))

it("does not meet a crater over its border when it comes again, until somebody digs there", () => run(Effect.gen(function*() {
  const crater = { x: 0, z: 3, radius: 9 }, gone = Effect.gen(function*() {
    const live = yield* Session.run(FieldGame)
    for (const message of [new Dig({ ...crater, depth: 4 }), new Sections({ count: 0 }), new Sections({ count: 1 })]) {
      live.submit(message)
      if (message instanceof Dig || message.count === 0) yield* live.tick()
    }
    return live
  })
  const alone = yield* gone, failed = yield* Effect.flip(alone.tick() as Effect.Effect<unknown, Session.TickFailed>)
  expect(String(failed.cause)).toMatch(/Field\/West and Field\/Sections\/.* meet at x 0, z -\d+, where one is -/)
  const again = yield* gone
  again.submit(new Fill(crater))
  yield* again.tick()
  expect(changes(again.checkpoint())).toEqual([])
})))

describe("text that is wrong", () => {
  const lone = "A".repeat(22), wrong = "Field/West was saved on"
  const saved = Effect.gen(function*() {
    const live = yield* Session.run(FieldGame)
    live.submit(new Dig({ x: -40, z: 3, radius: 9, depth: 4 }))
    yield* live.tick()
    return live.checkpoint()
  })
  const damaged = "The land of Field/West is damaged"
  /** The bytes of a tile, in the table of a save. */
  const heightsOf = (save: any, name: string) => Uint8Array.from(atob(save.geometry[name]), one => one.charCodeAt(0))
  it.each<[string, (land: { from: string; at: number[]; [key]: string[] }, save: any) => void, string | ((land: Written) => string)]>([
    ["is on another land", land => { land.from = lone }, `${wrong} the land ${lone}`],
    ["has a number that is none", land => { land.at[0] = 0.5 }, damaged],
    ["has a number below all", land => { land.at[0] = -1 }, damaged],
    ["has a number past the last one", land => { land.at[land.at.length - 1] = 25 }, damaged],
    ["has the same number twice", land => { land.at[1] = land.at[0]! }, damaged],
    ["has its numbers in another order", land => { land.at.reverse() }, damaged],
    ["has a name too few", land => { land[key].pop() }, damaged],
    ["has a tile where the land ends", land => { land.at[land.at.length - 1] = 24 }, damaged],
    ["names a tile that did not come along", (land, save) => { delete save.geometry[land[key][0]!] }, ({ [key]: [name] }) => `The geometry ${name} is missing`],
    ["names a mesh", land => { land[key][0] = lone }, `The geometry ${lone} is missing`],
    ["has a tile with a byte less", (land, save) => {
      save.geometry[land[key][0]!] = btoa(String.fromCharCode(...heightsOf(save, land[key][0]!).slice(1)))
    }, ({ [key]: [name] }) => `The geometry ${name} is damaged`],
    ["has a tile with the heights of another one", (land, save) => {
      save.geometry[land[key][0]!] = save.geometry[land[key][1]!]
    }, ({ [key]: [name] }) => `The geometry ${name} is damaged`]
  ])("is refused when it %s", (_, change, message) => run(Effect.gen(function*() {
    const save = JSON.parse(yield* saved), [land] = save.tree.root.children.find(({ name }: any) => name === "West").cells, was = structuredClone(land)
    change(land, save)
    const failed = yield* Effect.flip(Session.run(FieldGame, { resume: JSON.stringify(save) }))
    expect(failed._tag).toBe("InvalidCheckpoint")
    expect(failed.message).toContain(typeof message === "string" ? message : message(was))
  })))
})

it("rolls back a crater that was only guessed, and has the ground of before", () => run(Effect.gen(function*() {
  const Guns = Input.actions("Guns", { Fire: Input.button(), Aim: Input.axis({ steps: 10 }), Look: Input.axis({ steps: 10 }) }), gunner = Player.Id.make("gunner")
  class Range extends Node.Service<Range>()("Range", {
    make: Effect.fnUntraced(function*() {
      const land = yield* Land.add("Land", Land.make({ width: 128, depth: 128, height: () => 0 })), crates = yield* Node.group("Crates", Crate)
      for (const x of [2, 7, 12]) yield* crates.spawn({ x, z: 0 })
      yield* Player.each("Gunners", Node.implement(Node.Contract<{ readonly Gunner: true }, {}>()("Gunner"), {
        make: () => Effect.as(Node.process(Effect.gen(function*() {
          const { Fire, Aim } = yield* Input.read(Guns)
          if (Fire && (yield* Node.tick) % 4 === 0) yield* dig({ x: Aim * 20, z: 0, radius: 5, depth: 0.5 })
        })), {})
      }))
      return { land }
    })
  }) {}
  const open = shared(many(Node.simulation(Range, { input: [Guns] }), { room: "range", seats: 1 })), clean = yield* open, late = yield* open
  // It fires in tick 8 of forty. A machine that has not heard of the end fires in tick 12 too. The gunner looks elsewhere all
  // the time, so no guess is quite right and every tick runs again.
  const frame = (tick: number): Input.Frame => {
    const now = tick % 40, held = now >= 5 && now < 12
    return { actions: { [Guns.Fire.id]: { held, pressed: now === 5 }, [Guns.Aim.id]: tick > 80 ? 0.5 : 0.1, [Guns.Look.id]: tick % 10 / 10 }, groups: [] }
  }
  // The land in the state of a match, which only a renderer gets.
  const landIn = (machine: typeof late) => machine.read(range => range.land.shown) as unknown as Land.Land
  let undone = 0, kept = 0, known = landIn(late)
  for (let tick = 1; tick <= 160; tick++) {
    clean.line.enroll(tick, present([gunner]))
    clean.line.submit(tick, gunner, frame(tick))
    clean.line.advance()
    yield* clean.confirm(tick)
    late.line.enroll(tick, present([gunner]))
    late.line.advance()
    if (tick % 5) continue
    const before = known, guessed = landIn(late)
    for (let at = tick - 4; at <= tick; at++) late.line.submit(at, gunner, frame(at))
    yield* late.confirm(tick)
    known = landIn(late)
    expect(known.name).toBe(landIn(clean).name)
    expect(late.checkpoint(), `tick ${tick}`).toBe(clean.checkpoint())
    // A crater that the late machine alone had is gone, and the land is the one of before and not another like it.
    if (guessed !== before && known === before) undone++
    // The ticks that ran again made the same ground, and that is the same land.
    if (guessed !== before && known.name === guessed.name) {
      expect(known).toBe(guessed)
      kept++
    }
  }
  expect([undone, kept]).toEqual([4, 4])
  expect(late.progress().rollbacks).toBe(32)
})))

describe("a change after which two lands do not meet", () => {
  /** Raise a corner in one of the lands that have it, by its turn. A `height` that counts its calls can do that. */
  class Break extends Message.authority("Break", { x: Schema.Finite, z: Schema.Finite, turn: Schema.Int }) {}
  class Quarters extends Node.Service<Quarters>()("Quarters", {
    make: Effect.fnUntraced(function*() {
      for (const [name, x, z] of [["NW", -32, -32], ["NE", 32, -32], ["SW", -32, 32], ["SE", 32, 32]] as const) {
        yield* Land.add(name, Land.make({ width: 64, depth: 64, at: { x, z }, height: () => 0 }))
      }
      yield* Node.connect(Node.told(Dig), dig)
      yield* Node.connect(Node.told(Break), ({ x, z, turn }) => Effect.suspend(() => {
        let calls = 0
        return Land.change({ x, z, radius: 0 }, now => calls++ === turn ? 1 : now)
      }))
    })
  }) {}
  const ones = "where one is 1 high and the other is 0 high", others = "where one is 0 high and the other is 1 high"
  it.each<[string, readonly [x: number, z: number, turn: number], string]>([
    ["in the tile of the first one", [0, 40, 0], `Quarters/SW and Quarters/SE meet at x 0, z 40, ${ones}`],
    ["in the tile of the second one", [0, 40, 1], `Quarters/SW and Quarters/SE meet at x 0, z 40, ${others}`],
    ["along x", [-50, 0, 1], `Quarters/NW and Quarters/SW meet at x -50, z 0, ${others}`],
    ["at the corner of four lands, in the last of them", [0, 0, 3], `Quarters/NW and Quarters/SE meet at x 0, z 0, ${others}`]
  ])("is refused %s", (_, [x, z, turn], message) => run(Effect.gen(function*() {
    const live = yield* Session.run(Node.simulation(Quarters, { accepts: [Dig, Break] }))
    // A crater in all four of them is none.
    live.submit(new Dig({ x: 1, z: -2, radius: 9, depth: 0 }))
    live.submit(new Dig({ x: 5, z: 20, radius: 9, depth: 3 }))
    yield* live.tick()
    yield* live.tick()
    live.submit(new Break({ x, z, turn }))
    const failures: string[] = []
    // What was refused once is not what the next tick starts from.
    for (let i = 0; i < 3; i++) yield* Effect.catch(live.tick() as Effect.Effect<unknown, Session.TickFailed>, failed => Effect.sync(() => failures.push(String(failed.cause))))
    expect(failures.length).toBeGreaterThan(1)
    for (const failure of failures) expect(failure).toContain(message)
  })))
})

it("looks at the tiles of a crater and at no other, however large the land is", () => run(Effect.gen(function*() {
  class Desert extends Node.Service<Desert>()("Desert", {
    make: Effect.fnUntraced(function*() {
      yield* Land.add("Land", Land.make({ width: 1024, depth: 1024, height: (x, z) => (x * 7 + z * 3) % 5 }))
      yield* Crate.add("Crate", { x: 0, z: 0 })
      yield* Node.connect(Node.told(Dig), dig)
    })
  }) {}
  const live = yield* Session.run(Node.simulation(Desert, { accepts: [Dig] }))
  yield* live.tick()
  // The name of the first land takes all of its tiles, once.
  live.checkpoint()
  const { get } = Object.getOwnPropertyDescriptor(Tile.prototype, "digest")!, asked = new Set<Tile>()
  const digest = vi.spyOn(Tile.prototype, "digest", "get").mockImplementation(function(this: Tile) {
    asked.add(this)
    return get!.call(this)
  })
  for (let i = 1; i <= 3; i++) {
    live.submit(new Dig({ x: 200, z: 200, radius: 5, depth: i }))
    yield* live.tick()
    yield* live.tick()
    live.checkpoint()
  }
  digest.mockRestore()
  // It lies in one of 1,089 tiles: that of `make`, and one after each crater.
  expect(asked.size).toBe(4)
})))

describe("a node on the ground that it was spawned on", () => {
  const Guns = Input.actions("Digger", { Fire: Input.button(), Look: Input.axis({ steps: 10 }) }), digger = Player.Id.make("digger")
  /** It adds up its height in each tick, so two machines with another height are out of sync. */
  class Tree extends Node.Service<Tree>()("Tree", {
    make: ({ y }: { readonly y: number }) => Effect.gen(function*() {
      const sum = yield* Node.state(0)
      yield* Node.process(sum.update(all => all + y))
      return { y, sum: sum.get }
    })
  }) {}
  /** A tree at tick 5 and one at tick 15, where craters are dug at ticks 10 and 18. */
  class Hill extends Node.Service<Hill>()("Hill", {
    make: Effect.gen(function*() {
      yield* Land.add("Land", Land.make({ width: 64, depth: 64, height: () => 10 }))
      const trees = yield* Node.group("Trees", Tree)
      yield* Player.each("Diggers", Node.implement(Node.Contract<{ readonly Digger: true }, {}>()("Digger"), {
        make: () => Effect.as(Node.process(Effect.gen(function*() {
          if ((yield* Input.read(Guns)).Fire) yield* dig({ x: 0, z: 0, radius: 5, depth: 4 })
        })), {})
      }))
      yield* Node.process(Effect.gen(function*() {
        const tick = yield* Node.tick
        if (tick === 5 || tick === 15) yield* trees.spawn({ y: yield* heightAt(0, 0) })
      }))
      return { trees: Effect.map(trees.all, all => all.map(({ y }) => y)) }
    })
  }) {}
  const Game = Node.simulation(Hill, { input: [Guns] })
  const frame = (tick: number): Input.Frame => {
    const held = tick === 10 || tick === 18
    return { actions: { [Guns.Fire.id]: { held, pressed: held }, [Guns.Look.id]: tick % 10 / 10 }, groups: [] }
  }

  it("has the same height for whoever loads the match after a crater, and after a rollback over one", () => run(Effect.gen(function*() {
    const match = many(Game, { room: "hill", seats: 1 }), clean = yield* shared(match), late = yield* shared(match)
    const treesOf = (machine: typeof clean) => machine.read(hill => hill.trees)
    const step = (machine: typeof clean, tick: number) => Effect.suspend(() => {
      machine.line.enroll(tick, present([digger]))
      machine.line.submit(tick, digger, frame(tick))
      machine.line.advance()
      return machine.confirm(tick)
    })
    const joined: (typeof clean)[] = []
    let guessed: readonly number[] = []
    for (let tick = 1; tick <= 40; tick++) {
      for (const machine of [clean, ...joined]) yield* step(machine, tick)
      // Between the first tree and its crater, after that crater, and after both.
      if (tick === 7 || tick === 12 || tick === 20) joined.push(yield* shared(match, { checkpoint: clean.checkpoint() }))
      // This one hears of a crater up to seven ticks later, and has spawned a tree on the ground of before by then.
      late.line.enroll(tick, present([digger]))
      late.line.advance()
      if (tick === 15) guessed = treesOf(late)
      if (tick % 8) continue
      for (let at = tick - 7; at <= tick; at++) late.line.submit(at, digger, frame(at))
      yield* late.confirm(tick)
      expect(late.checkpoint(), `tick ${tick}`).toBe(clean.checkpoint())
    }
    expect(guessed).toEqual([10, 10])
    for (const machine of [clean, late, ...joined]) {
      expect(treesOf(machine)).toEqual([10, 6])
      expect(machine.checkpoint()).toBe(clean.checkpoint())
    }
  })))
})

it("says what is wrong", () => run(Effect.gen(function*() {
  const circle = { x: 0, z: 0, radius: 3 }, flat = Land.make({ width: 32, depth: 32, height: () => 0 })
  const playing = (make: Effect.Effect<unknown, never, any>, change: Effect.Effect<void, never, any>, authority?: "server") => Effect.gen(function*() {
    class Root extends Node.Service<Root>()("Root", {
      make: () => Effect.gen(function*() {
        yield* Land.add("Land", flat)
        yield* make
        yield* Node.process(change)
      })
    }) {}
    const live = yield* Session.run(Node.simulation(Root as never, { ...(authority && { authority }) }) as never) as Effect.Effect<Session.Running>
    yield* live.tick()
  })
  const fails = (...all: Parameters<typeof playing>) =>
    Effect.map(Effect.flip(Effect.sandbox(playing(...all) as Effect.Effect<void, unknown>)), cause => String(cause))
  const change = Land.change(circle, () => 1)
  expect(yield* fails(change, Effect.void)).toContain("Land.change changes the match, and Root is still being made. Use `Land.edit` before `Land.add`")
  expect(yield* fails(Effect.void, Land.change(circle, () => NaN))).toContain("`Land.change` gave NaN at x 0, z -3, where the land was 0 high")
  for (const authority of [undefined, "server"] as const) yield* playing(Effect.void, change, authority)
})))
