/**
 * Reef Runner: one dive, a pool of air and three upgrades.
 *
 * The reef is the whole game. A node of the page around it turns a key into the tile it leads to, and remembers the last
 * thing the reef said.
 */
import { Effect, Option, Result, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Progression } from "arcadekit/progression"

export const Diver = Progression.define({
  name: "Diver",
  levels: [
    { xp: 0 }, { xp: 10, points: 1 }, { xp: 30, points: 1 },
    { xp: 50, points: 1 }, { xp: 80, points: 1, unlocks: ["Vault"] }
  ],
  skills: {
    Fins: { costs: [1] },
    Tank: { costs: [1, 2] },
    Magnet: { costs: [1], level: 3, requires: { Fins: 1 } }
  }
})

export const reef = [
  "SP.#P.P",
  ".#.P.#.",
  "P.G#P.P",
  "#P..#..",
  "P.#P.PV"
] as const
export const width = reef[0].length
export const tiles = [...reef.join("")]
export const vault = tiles.indexOf("V")
export const pearls = tiles.flatMap((t, i) => t === "P" || t === "G" ? [i] : [])
const cell = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: tiles.length - 1 }))
/** How a dive stands. */
export interface Model {
  readonly diver: typeof Diver.schema.Type
  readonly position: number
  readonly moves: number
  readonly remaining: readonly number[]
}
export type Skill = typeof Diver.skill.Type
/** The reef before anybody moved, which the page also draws until its session is there. */
export const start: Model = { diver: Diver.initial(), position: tiles.indexOf("S"), moves: 0, remaining: pearls }
export const capacity = (m: Model) => 12 + 4 * m.diver.ranks.Tank
// Keep moves spent even when the player changes tanks.
export const air = (m: Model) => Math.max(0, capacity(m) - m.moves)
// At zero air, check whether reallocating available points could still save the dive.
export function canExtend(m: Model): boolean {
  let diver = Diver.respec(m.diver)
  while (air({ ...m, diver }) === 0) {
    const rank = Diver.train(diver, "Tank")
    if (Result.isFailure(rank)) return false
    diver = rank.success
  }
  return true
}
export const won = (m: Model) => m.position === vault
export const xp = (cells: readonly number[]) => cells.reduce((sum, i) => sum + (tiles[i] === "G" ? 30 : 10), 0)
const dx = (a: number, b: number) => Math.abs(a % width - b % width)
const dy = (a: number, b: number) => Math.abs(Math.floor(a / width) - Math.floor(b / width))

/** The cell one step away, or null where that step leaves the reef or wraps around a row. */
export function ahead(from: number, right: number, down: number) {
  const to = from + right + width * down
  return to >= 0 && to < tiles.length && from % width + right === to % width ? to : null
}

class Moved extends Message.make("Moved", { to: cell }) {}
class Collected extends Message.make("Collected", { cells: Schema.Array(cell) }) {}
export class LeveledUp extends Message.make("LeveledUp", { level: Diver.level }) {}
export class Unlocked extends Message.make("Unlocked", { reward: Diver.unlock }) {}
class Trained extends Message.make("Trained", { skill: Diver.skill }) {}
class Reassigned extends Message.make("Reassigned") {}
class Finished extends Message.make("Finished") {}
class OutOfAir extends Message.make("OutOfAir") {}
class Unreachable extends Message.make("Unreachable") {}
class NeedFins extends Message.make("NeedFins") {}
class Locked extends Message.make("Locked") {}
class Blocked extends Message.make("Blocked", { reason: Diver.failure }) {}

/** What the submarine is told. A tile of the page is a place to go, and so is an arrow key. */
export const Sub = Input.actions("Sub", {
  Respec: Input.button()
})
export const SubKeys = Input.bind(Sub, { Respec: [] })
export class Move extends Message.player("Sub.Move", { to: cell }) {}
export class Train extends Message.player("Sub.Train", { skill: Diver.skill }) {}

export function blocked(m: Model, to: number) {
  if (won(m)) return new Finished()
  if (!air(m)) return new OutOfAir()
  const x = dx(m.position, to), y = dy(m.position, to)
  if (Math.max(x, y) !== 1 || tiles[to] === "#") return new Unreachable()
  if (x && y && !m.diver.ranks.Fins) return new NeedFins()
  if (to === vault && !Diver.unlocked(m.diver, "Vault")) return new Locked()
  return null
}

export class ReefRunner extends Node.Service<ReefRunner>()("ReefRunner", {
  make: Effect.fnUntraced(function*() {
    const diver = yield* Node.state(start.diver)
    const position = yield* Node.state(start.position)
    const moves = yield* Node.state(start.moves)
    const remaining = yield* Node.state(start.remaining)
    const dive: Effect.Effect<Model> = Effect.all({
      diver: diver.get, position: position.get, moves: moves.get, remaining: remaining.get
    })

    yield* Node.connect(Player.anyone.told(Move), Effect.fnUntraced(function*({ data: { to } }) {
      const now = yield* dive, reason = blocked(now, to)
      if (reason) return yield* Node.announce(reason)
      yield* position.set(to)
      yield* moves.update(n => n + 1)
      yield* Node.announce(new Moved({ to }))
      const cells = now.remaining.filter(i => dx(i, to) + dy(i, to) <= now.diver.ranks.Magnet)
      if (!cells.length) return
      const gain = Diver.gain(now.diver, xp(cells))
      yield* remaining.set(now.remaining.filter(i => !cells.includes(i)))
      yield* diver.set(gain.state)
      yield* Node.announce(new Collected({ cells }))
      for (const level of gain.levels) yield* Node.announce(new LeveledUp({ level }))
      for (const reward of gain.unlocks) yield* Node.announce(new Unlocked({ reward }))
    }))
    yield* Node.connect(Player.anyone.told(Train), Effect.fnUntraced(function*({ data: { skill } }) {
      if (won(yield* dive)) return yield* Node.announce(new Finished())
      const result = Diver.train(yield* diver.get, skill)
      if (Result.isFailure(result)) return yield* Node.announce(new Blocked({ reason: result.failure }))
      yield* diver.set(result.success)
      yield* Node.announce(new Trained({ skill }))
    }))
    yield* Node.connect(Player.anyone.pressed(Sub.Respec), Effect.fnUntraced(function*() {
      if (won(yield* dive)) return yield* Node.announce(new Finished())
      yield* diver.update(Diver.respec)
      yield* Node.announce(new Reassigned())
    }))
    return { dive }
  })
}) {}

export const ReefRunnerGame = Node.simulation(ReefRunner, {
  input: [Sub], accepts: [Move, Train],
  emits: [
    Moved, Collected, LeveledUp, Unlocked, Finished, OutOfAir, Unreachable,
    NeedFins, Locked, Trained, Blocked, Reassigned
  ]
})

/** One button for every way to swim, because a direction a handler reads off an axis is gone by the next tick. */
export const Keys = Input.actions("Reef", {
  West: Input.button(),
  East: Input.button(),
  North: Input.button(),
  South: Input.button(),
  Northwest: Input.button(),
  Northeast: Input.button(),
  Southwest: Input.button(),
  Southeast: Input.button(),
  Fins: Input.button(),
  Tank: Input.button(),
  Magnet: Input.button(),
  Restart: Input.button()
})
export const DefaultKeys = Input.bind(Keys, {
  West: [Input.key("ArrowLeft"), Input.key("KeyA")],
  East: [Input.key("ArrowRight"), Input.key("KeyD")],
  North: [Input.key("ArrowUp"), Input.key("KeyW")],
  South: [Input.key("ArrowDown"), Input.key("KeyS")],
  Northwest: [Input.key("KeyQ")],
  Northeast: [Input.key("KeyE")],
  Southwest: [Input.key("KeyZ")],
  Southeast: [Input.key("KeyC")],
  Fins: [Input.key("Digit1")],
  Tank: [Input.key("Digit2")],
  Magnet: [Input.key("Digit3")],
  Restart: [Input.key("KeyR")]
})

const learned = {
  Fins: "Fins equipped! Tap a diagonal tile or use Q, E, Z and C.",
  Tank: "Tank upgraded! You can swim 4 more moves.",
  Magnet: "Magnet equipped! Each move also collects pearls directly beside you."
}

/** One dive as the page follows it: the reef, and the last thing it said. */
export class Dive extends Node.Service<Dive>()("Dive", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Reef", ReefRunnerGame)
    const note = yield* Node.state("")

    for (const [key, right, down] of [
      [Keys.West, -1, 0], [Keys.East, 1, 0], [Keys.North, 0, -1], [Keys.South, 0, 1],
      [Keys.Northwest, -1, -1], [Keys.Northeast, 1, -1], [Keys.Southwest, -1, 1], [Keys.Southeast, 1, 1]
    ] as const) {
      // A step off the reef is no move at all.
      yield* Node.connect(Seat.anyone.pressed(key), Effect.fnUntraced(function*() {
        const to = Option.map(yield* match.read(reef => reef.dive), ({ position }) => ahead(position, right, down))
        if (Option.isSome(to) && to.value !== null) yield* Seat.of(Seat.first).tell(new Move({ to: to.value }))
      }))
    }
    for (const skill of Diver.skills) {
      yield* Node.connect(Seat.anyone.pressed(Keys[skill]), () => Seat.of(Seat.first).tell(new Train({ skill })))
    }

    yield* Node.connect(match.heard(NeedFins), () => note.set("Upgrade Fins to swim diagonally."))
    yield* Node.connect(match.heard(Locked), () => note.set("Reach level 5 to unlock the vault."))
    yield* Node.connect(match.heard(Reassigned), () => note.set("Points returned. Choose your new upgrades."))
    yield* Node.connect(match.heard(Trained), ({ skill }) => note.set(learned[skill]))
    yield* Node.connect(match.heard(Collected), Effect.fnUntraced(function*({ cells }) {
      const { diver } = Option.getOrThrow(yield* match.read(reef => reef.dive))
      yield* note.set("+" + xp(cells) + " XP · " + Diver.view(diver).remaining + " XP to the next level.")
    }))
    yield* Node.connect(match.heard(LeveledUp), ({ level }) => note.set("Level " + level + "! Choose an upgrade."))
    yield* Node.connect(match.heard(Unlocked), () => note.set("Level 5! The vault is open. Swim to the chest."))
    return { match, note: note.get }
  })
}) {}

/** Starting over is a new dive in the same reef. */
export class Expedition extends Node.Service<Expedition>()("Expedition", {
  make: Effect.fnUntraced(function*() {
    const dives = yield* Node.group("Dives", Dive)
    yield* dives.spawn()
    yield* Node.connect(Seat.anyone.pressed(Keys.Restart), () => Effect.andThen(dives.free(), dives.spawn()))
  })
}) {}
