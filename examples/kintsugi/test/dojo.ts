import { Player } from "arcadekit"
import { Story } from "arcadekit/testing"
import { Duelist } from "../src/fight/controls.ts"
import { Duel, DuelLogic } from "../src/fight/duel.ts"
import type { DuelProps, Fighter, Look } from "../src/fight/model.ts"

export const players = [Player.Id.make("0"), Player.Id.make("1")] as const
/** Luck that can be repeated without a session around it. */
export const dice = (seed: number) => () => {
  seed = seed + 0x6d2b79f5 | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}
export const plain: DuelProps = { looks: [0, 0], cpu: [null, null], training: false, quick: true }

type Button = "Up" | "Down" | "Light" | "Heavy" | "Special" | "Mend" | "Grab" | "Art" | "Dash"

/** A duel at the start of its first round, with two pairs of hands that a test can use. */
export function hall(story: Story.Story) {
  const state = () => story.model(Duel)!
  const fighter = (seat: Look): Fighter => state().fighters[seat]
  const move = (seat: Look, x: number) => story.hold(players[seat], Duelist.Move, x)
  const hold = (seat: Look, button: Button, down = true) => story.hold(players[seat], Duelist[button], down)
  /** Hold a button for one tick. */
  const tap = (seat: Look, button: Button) => {
    hold(seat, button)
    story.tick()
    hold(seat, button, false)
  }
  const until = (done: () => boolean, patience = 400) => {
    for (let i = 0; i < patience; i++) {
      if (done()) return i
      story.tick()
    }
    const doing = state().fighters.map(f => `${f.action} ${f.frame} at ${f.x}`)
    throw new Error(`Nothing happened in ${patience} ticks: ${doing.join(", ")}`)
  }
  const gap = () => Math.abs(fighter(0).x - fighter(1).x)
  /** Walk up to each other until they stand this far apart. */
  const meet = (distance = 0.75) => {
    move(0, 1)
    move(1, -1)
    until(() => gap() <= distance)
    move(0, 0)
    move(1, 0)
    story.tick()
  }
  const heard = (kind: string) => state().impacts.filter(impact => impact.kind === kind)
  until(() => state().phase === "fight")
  return { story, state, fighter, move, hold, tap, until, gap, meet, heard }
}
export type Hall = ReturnType<typeof hall>

export const enter = (props: Partial<DuelProps> = {}, seed = 7) =>
  Story.simulate(DuelLogic, { props: { ...plain, ...props }, roster: players, seed })
