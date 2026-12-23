/**
 * Reef Runner: one dive, a pool of air and three upgrades.
 *
 * The reef is the whole game. The local scene around it turns a key into the tile it leads to, and remembers the last
 * thing the reef said.
 */
import { Result, Schema } from "effect"
import { Input, Message, Scene, Session } from "arcadekit"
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
  Move: Input.choice({ to: cell }),
  Train: Input.choice({ skill: Diver.skill }),
  Respec: Input.button()
})

export function blocked(m: Model, to: number) {
  if (won(m)) return new Finished()
  if (!air(m)) return new OutOfAir()
  const x = dx(m.position, to), y = dy(m.position, to)
  if (Math.max(x, y) !== 1 || tiles[to] === "#") return new Unreachable()
  if (x && y && !m.diver.ranks.Fins) return new NeedFins()
  if (to === vault && !Diver.unlocked(m.diver, "Vault")) return new Locked()
  return null
}

export const ReefRunner = Scene.simulation({
  name: "ReefRunner",
  model,
  input: Sub,
  emits: [
    Moved, Collected, LeveledUp, Unlocked, Finished, OutOfAir, Unreachable,
    NeedFins, Locked, Trained, Blocked, Reassigned
  ],
  shares: ({ model }) => model,
  invariants: {
    "Every pearl pays once": ({ model: m }) => m.diver.xp === Math.min(Diver.maxXp, xp(pearls) - xp(m.remaining)),
    "Only a level five diver can enter the vault": ({ model: m }) => !won(m) || Diver.unlocked(m.diver, "Vault")
  }
})
export const ReefRunnerLogic = ReefRunner.logic({
  init: initial,
  on: {
    Move($, { to }) {
      const { model } = $
      const reason = blocked(model, to)
      if (reason) return $.emit(reason)
      const moved = $.evolve({ position: to, moves: n => n + 1 }).emit(new Moved({ to }))
      const cells = model.remaining.filter(i => dx(i, to) + dy(i, to) <= model.diver.ranks.Magnet)
      if (!cells.length) return moved
      const gain = Diver.gain(model.diver, xp(cells))
      const rewards = [
        ...gain.levels.map(level => new LeveledUp({ level })),
        ...gain.unlocks.map(reward => new Unlocked({ reward }))
      ]
      // `emit` carries one message, so a run of rewards folds into the transition it belongs to.
      return rewards.reduce(
        (step, reward) => step.emit(reward),
        moved.evolve({ remaining: rest => rest.filter(i => !cells.includes(i)), diver: gain.state })
          .emit(new Collected({ cells }))
      )
    },
    Train($, { skill }) {
      if (won($.model)) return $.emit(new Finished())
      const result = Diver.train($.model.diver, skill)
      return Result.isFailure(result) ? $.emit(new Blocked({ reason: result.failure }))
        : $.evolve({ diver: result.success }).emit(new Trained({ skill }))
    },
    Respec: $ =>
      won($.model) ? $.emit(new Finished())
        : $.evolve({ diver: Diver.respec($.model.diver) }).emit(new Reassigned())
  }
})

/** One button for every way to swim, because a direction a handler reads off an axis is gone by the next tick. */
export const Keys = Input.actions("Reef", {
  West: Input.button([Input.key("ArrowLeft"), Input.key("KeyA")]),
  East: Input.button([Input.key("ArrowRight"), Input.key("KeyD")]),
  North: Input.button([Input.key("ArrowUp"), Input.key("KeyW")]),
  South: Input.button([Input.key("ArrowDown"), Input.key("KeyS")]),
  Northwest: Input.button([Input.key("KeyQ")]),
  Northeast: Input.button([Input.key("KeyE")]),
  Southwest: Input.button([Input.key("KeyZ")]),
  Southeast: Input.button([Input.key("KeyC")]),
  Fins: Input.button([Input.key("Digit1")]),
  Tank: Input.button([Input.key("Digit2")]),
  Magnet: Input.button([Input.key("Digit3")]),
  Restart: Input.button([Input.key("KeyR")])
})

const shell = Schema.Struct({ run: Schema.Int, note: Schema.String })
export type Shell = typeof shell.Type

/** The page around the dive: which dive is on, and the last thing the reef said about it. */
export const Dive = Scene.local({ name: "Dive", model: shell, input: Keys })

/** One step of the submarine, from whichever handler the key belongs to. A step off the reef is no move at all. */
const swim = <T, $ extends {
  readonly get: (contract: typeof ReefRunner) => Model | undefined
  readonly press: (input: Input.Pressable) => T
}>($: $, right: number, down: number): T | $ => {
  const reef = $.get(ReefRunner)
  const to = reef === undefined ? null : ahead(reef.position, right, down)
  return to === null ? $ : $.press(Sub.Move({ to }))
}

const learned = {
  Fins: "Fins equipped! Tap a diagonal tile or use Q, E, Z and C.",
  Tank: "Tank upgraded! You can swim 4 more moves.",
  Magnet: "Magnet equipped! Each move also collects pearls directly beside you."
}

export const DiveLogic = Dive.logic({
  uses: [Scene.optional(ReefRunner)],
  children: ({ model }) => ({ reef: Session.local(ReefRunnerLogic, { key: String(model.run) }) }),
  init: () => ({ run: 0, note: "" }),
  on: {
    West: $ => swim($, -1, 0),
    East: $ => swim($, 1, 0),
    North: $ => swim($, 0, -1),
    South: $ => swim($, 0, 1),
    Northwest: $ => swim($, -1, -1),
    Northeast: $ => swim($, 1, -1),
    Southwest: $ => swim($, -1, 1),
    Southeast: $ => swim($, 1, 1),
    Fins: $ => $.press(Sub.Train({ skill: "Fins" })),
    Tank: $ => $.press(Sub.Train({ skill: "Tank" })),
    Magnet: $ => $.press(Sub.Train({ skill: "Magnet" })),
    // A new dive is a new session of the same reef.
    Restart: $ => $.set({ run: $.model.run + 1, note: "" }),
    ReefRunner: {
      NeedFins: $ => $.evolve({ note: "Upgrade Fins to swim diagonally." }),
      Locked: $ => $.evolve({ note: "Reach level 5 to unlock the vault." }),
      Reassigned: $ => $.evolve({ note: "Points returned. Choose your new upgrades." }),
      Trained: ($, { skill }) => $.evolve({ note: learned[skill] }),
      Collected: ($, { cells }) => {
        const reef = $.get(ReefRunner)
        const left = reef === undefined ? 0 : Diver.view(reef.diver).remaining
        return $.evolve({ note: "+" + xp(cells) + " XP · " + left + " XP to the next level." })
      },
      LeveledUp: ($, { level }) => $.evolve({ note: "Level " + level + "! Choose an upgrade." }),
      Unlocked: $ => $.evolve({ note: "Level 5! The vault is open. Swim to the chest." })
    }
  }
})

/** The reef before its session has answered, so the page never reads a hole. */
export const nothing: Model = initial()
