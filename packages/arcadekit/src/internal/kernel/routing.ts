/**
 * Who receives which action of which player. Decided once per tick from the last commit, so that a scene which opens
 * on tick T captures from T + 1, and the answer holds for every handler of the tick.
 */
import { neutral } from "../../input/frame.js"
import { isPress, level } from "../input.js"
import { byText, type Input, inside, type Live, type State } from "./records.js"

/**
 * What one node reads for one action: the strongest axis of the members it hears, the lowest slot on a tie, and a
 * button as down if any of them holds it.
 */
export function strongest(
  hears: (live: Live, player: string, action: string) => boolean,
  { roster, frames }: Input,
  live: Live,
  action: string
) {
  return roster.reduce((best, player) => {
    const own = hears(live, player, action) ? level(frames[player]?.actions[action]) : 0
    return Math.abs(own) > Math.abs(best) ? own : best
  }, 0)
}

/** What one node reads for one action of one named member. Neutral while a scene elsewhere captures it. */
export function received(
  hears: (live: Live, player: string, action: string) => boolean,
  { frames }: Input,
  live: Live,
  player: string,
  action: string
) {
  return hears(live, player, action) ? level(frames[player]?.actions[action]) : 0
}

export function route(
  order: readonly Live[],
  spent: State["spent"],
  { roster, frames }: Input,
  globals: readonly string[]
) {
  const listens = ({ owner, node: { opener } }: Live, player: string) =>
    (owner === null || owner === player) && (opener === null || opener === player)
  /** A scene nobody sees is still told what it asked for, but no press reaches it and it holds none back. */
  const takes = (live: Live, player: string) => !live.hidden && listens(live, player)
  const withholds = ({ owner, scene: { captures } }: Live, player: string, action: string) =>
    (owner === null || owner === player) && !globals.includes(action) &&
    (captures === "all" || captures?.includes(action) === true)
  /**
   * From the outside in. Among the captors no other captor contains, unowned beats player-owned, then the most recent
   * mount wins, then the later in tree order. The captors inside that one compete again by the same rule, so a player's
   * panel keeps its own player inside a race-wide dialog, and the dialog still beats a panel outside it.
   */
  const front = (captors: readonly Live[]): Live | undefined => {
    const outer = captors.filter(live => !captors.some(other => other !== live && inside(live, other)))
    const winner = outer.reduce<Live | undefined>((best, next) => {
      if (!best) return next
      if ((best.owner === null) !== (next.owner === null)) return best.owner === null ? best : next
      return best.node.mounted > next.node.mounted ? best : next
    }, undefined)
    if (winner === undefined) return undefined
    const nested = captors.filter(live => live !== winner && inside(live, winner))
    return nested.length > 0 ? front(nested) : winner
  }
  // Most ticks have no captor at all, and every read of every scene asks.
  const captors = order.filter(live => live.scene.captures !== undefined && !live.hidden)
  const captor = (player: string, action: string) =>
    captors.length === 0 ? undefined : front(captors.filter(live => withholds(live, player, action)))

  const blocked = new Map(roster.map(player => {
    const { actions, groups } = frames[player] ?? neutral
    const isHeld = (action: string) => {
      const value = actions[action]
      return isPress(value) && value.held
    }
    const now = new Set(spent[player]?.filter(isHeld))
    for (const action of groups.flat()) now.delete(action) // A new press is decided afresh.
    for (const group of groups) {
      // The press belongs to the front captor that receives one of its actions. The rest of the group is blocked.
      const winner = front(order.filter(live =>
        group.some(action =>
          captor(player, action) === live &&
          order.some(to => to.scene.input?.includes(action) && inside(to, live) && takes(to, player)))))
      if (winner) {
        for (const action of group) {
          if (!globals.includes(action) && captor(player, action) !== winner) now.add(action)
        }
      }
    }
    return [player, { now, later: [...now].filter(isHeld).sort(byText) }] as const
  }))

  return {
    /** Whether this node answers to a member at all: its owner, and the seat that opened it, come first. */
    listens,
    /** The scene that captures everything, if one does. Views outside it are inert. */
    modal: front(captors.filter(live => live.scene.captures === "all")),
    hears(live: Live, player: string, action: string) {
      if (!takes(live, player) || blocked.get(player)?.now.has(action)) return false
      const winner = captor(player, action)
      return winner === undefined || inside(live, winner)
    },
    spent: Object.fromEntries(
      [...blocked].flatMap(([player, { later }]) => later.length > 0 ? [[player, later]] : [])
    ) as State["spent"]
  }
}
