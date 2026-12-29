/**
 * What the page holds for its players: an element of a view with `h.hold`, or a control that is drawn on a picture. The
 * sampler of the seat treats it like a key, so a frame does not tell them apart.
 */
import type { Action, LevelOf } from "../../input/actions.js"
import type { Hold } from "../../input/sampler.js"
import { clamp } from "../input.js"
import { short } from "../parts.js"
import type { Spot } from "./views.js"

/** The attribute of an element that holds an action, which says which one and for which node. */
export const holdMark = "data-arcadekit-hold"

/** What is held, and for an axis the way that it runs across the box. */
export interface Holds {
  readonly action: Action
  readonly along?: "x" | "y" | undefined
}
/** A place in a box, in parts of its size from the upper left. */
export interface Place {
  readonly x: number
  readonly y: number
}
/** Something that a player holds now. */
export interface Held {
  readonly move: (at: Place) => void
  readonly end: () => void
}
interface Entry extends Held {
  readonly spot: Spot
}

/** What a pointer at this place holds. A vector keeps the way to a pointer that is beyond the edge. */
function valueOf({ action: { control }, along = "x" }: Holds, at: Place): LevelOf<Action> {
  switch (control._tag) {
    case "Axis": return clamp(2 * at[along] - 1)
    case "Button": return 1
    case "Vector": return short(2 * at.x - 1, 2 * at.y - 1)
    default: {
      const never: never = control
      throw new TypeError(`Unknown control ${JSON.stringify(never)}`)
    }
  }
}

export class Holding {
  /** The actions that marks name. There are no more of them than the page and its games declare. */
  private readonly actions = new Map<string, Holds["action"]>()
  private readonly held = new Set<Entry>()

  constructor(
    /**
     * The player whose press it is, or nothing when the node is gone or something in front of it holds everything back.
     * That is the player of its branch, else the one who does it, else the first one.
     */
    private readonly whose: (spot: Spot, by?: string) => string | undefined,
    private readonly hold: (player: string, action: Holds["action"], value: LevelOf<Action>, time?: number) => Hold
  ) {}

  /** What an element says of itself to hold an action for a node. */
  mark({ source, node }: Spot, { action, along }: Holds): string {
    this.actions.set(action.id, action)
    return JSON.stringify([source, node, action.id, along])
  }
  /** Hold what the mark of an element says. */
  read(mark: string, at?: Place, time?: number): Held | undefined {
    const [source, node, id, along] = JSON.parse(mark) as [string, number, string, "x" | "y" | null]
    const action = this.actions.get(id)
    return action && this.begin({ source, node }, { action, along: along ?? undefined }, at, undefined, time)
  }
  /** Without a place only a button is held, such as with a key of this player. */
  begin(spot: Spot, holds: Holds, at?: Place, by?: string, time?: number): Held | undefined {
    const player = this.whose(spot, by)
    if (player === undefined || !at && holds.action.control._tag !== "Button") return undefined
    const hold = this.hold(player, holds.action, valueOf(holds, at ?? { x: 0.5, y: 0.5 }), time)
    const entry: Entry = {
      spot, move: at => hold.move(valueOf(holds, at)),
      end: () => {
        this.held.delete(entry)
        hold.end()
      }
    }
    this.held.add(entry)
    return entry
  }
  /** Whether something is held for this node of the page. */
  has(node: number) {
    for (const { spot } of this.held) if (spot.source === "" && spot.node === node) return true
    return false
  }
  /** Let go of what is behind something now, and of what is gone. */
  settle() {
    for (const { spot, end } of this.held) if (this.whose(spot) === undefined) end()
  }
}
