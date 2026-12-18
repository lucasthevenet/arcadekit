import { Result, Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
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
const pearls = tiles.flatMap((t, i) => t === "P" || t === "G" ? [i] : [])
const cell = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: tiles.length - 1 }))
const model = Schema.Struct({
  diver: Diver.schema, position: cell, moves: Schema.Int, remaining: Schema.Array(cell)
})
export type Model = typeof model.Type
export type Skill = typeof Diver.skill.Type
const initial = (): Model => ({ diver: Diver.initial(), position: tiles.indexOf("S"), moves: 0, remaining: pearls })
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

class Moved extends Event.make("Moved", { to: cell }) {}
class Collected extends Event.make("Collected", { cells: Schema.Array(cell) }) {}
export class LeveledUp extends Event.make("LeveledUp", { level: Diver.level }) {}
export class Unlocked extends Event.make("Unlocked", { reward: Diver.unlock }) {}
class Trained extends Event.make("Trained", { skill: Diver.skill }) {}
class Reassigned extends Event.make("Reassigned") {}
class Restarted extends Event.make("Restarted") {}
class Finished extends Rejection.make("Finished") {}
class OutOfAir extends Rejection.make("OutOfAir") {}
class Unreachable extends Rejection.make("Unreachable") {}
class NeedFins extends Rejection.make("NeedFins") {}
class Locked extends Rejection.make("Locked") {}
class Blocked extends Rejection.make("Blocked", { reason: Diver.failure }) {}

export class Move extends Action.player("Move", {
  input: { to: cell }, events: [Moved, Collected, LeveledUp, Unlocked],
  rejects: [Finished, OutOfAir, Unreachable, NeedFins, Locked]
}) {}
export class Train extends Action.player("Train", {
  input: { skill: Diver.skill }, events: [Trained], rejects: [Finished, Blocked]
}) {}
export class Respec extends Action.make("Respec", { events: [Reassigned], rejects: [Finished] }) {}
export class Restart extends Action.make("Restart", { events: [Restarted] }) {}

export function blocked(m: Model, to: number) {
  if (won(m)) return new Finished()
  if (!air(m)) return new OutOfAir()
  const x = dx(m.position, to), y = dy(m.position, to)
  if (Math.max(x, y) !== 1 || tiles[to] === "#") return new Unreachable()
  if (x && y && !m.diver.ranks.Fins) return new NeedFins()
  if (to === vault && !Diver.unlocked(m.diver, "Vault")) return new Locked()
  return null
}

export const ReefRunner = Scene.define({
  name: "ReefRunner", model, clock: Tick.fixed(30), actions: [Move, Train, Respec, Restart]
}).logic({
  init: initial,
  decide: {
    Move({ model }, { to }) {
      const reason = blocked(model, to)
      if (reason) return reason
      const moved = new Moved({ to })
      // Players choose a destination. The scene determines the catch and the XP award.
      const cells = model.remaining.filter(i => dx(i, to) + dy(i, to) <= model.diver.ranks.Magnet)
      if (!cells.length) return [moved]
      const gain = Diver.gain(model.diver, xp(cells))
      return [moved, new Collected({ cells }),
        ...gain.levels.map(level => new LeveledUp({ level })),
        ...gain.unlocks.map(reward => new Unlocked({ reward }))]
    },
    Train({ model }, { skill }) {
      if (won(model)) return new Finished()
      const result = Diver.train(model.diver, skill)
      return Result.isFailure(result) ? new Blocked({ reason: result.failure }) : [new Trained({ skill })]
    },
    Respec: ({ model }) => won(model) ? new Finished() : [new Reassigned()],
    Restart: () => [new Restarted()]
  },
  evolve: {
    Moved: (m, { to }) => ({ ...m, position: to, moves: m.moves + 1 }),
    Collected: (m, { cells }) => ({
      ...m, remaining: m.remaining.filter(i => !cells.includes(i)),
      diver: Diver.gain(m.diver, xp(cells)).state
    }),
    LeveledUp: m => m,
    Unlocked: m => m,
    Trained: (m, { skill }) => ({ ...m, diver: Result.getOrThrow(Diver.train(m.diver, skill)) }),
    Reassigned: m => ({ ...m, diver: Diver.respec(m.diver) }),
    Restarted: initial
  },
  invariants: {
    "Every pearl pays once": m => m.diver.xp === Math.min(Diver.maxXp, xp(pearls) - xp(m.remaining)),
    "Only a level five diver can enter the vault": m => !won(m) || Diver.unlocked(m.diver, "Vault")
  }
})
