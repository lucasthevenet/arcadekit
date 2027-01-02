/** What bots do with the controls of a player, in place of the devices of that player. */
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { Action, Group, LevelOf } from "../../input/actions.js"
import { type Entry, type Frame, neutral } from "../../input/frame.js"
import type { Sent } from "../../Message.js"
import { freeze } from "../data.js"
import { scalar } from "../input.js"
import { levels } from "../parts.js"
import { said } from "../said.js"
import type { State } from "./cell.js"
import { type Run, type Tree, within } from "./tree.js"

/**
 * What a bot does in one tick, by id or tag: where an axis is, whether a button is down, the data of the messages it sends.
 */
export type Doing = Readonly<Record<string, number | boolean | readonly Schema.Json[]>>

/** A node that works the controls of a player. */
export interface Drive {
  /** The owner of its branch. Without one it is the only player of the game. */
  readonly player: string | undefined
  /** Nothing leaves the controls to the devices of the player. */
  readonly think: Run<Doing | undefined>
  /** The buttons it held down in the last tick. */
  readonly down: State<readonly string[]> & { readonly at: number }
}

/** What a bot said, by the name of each action, held to what a device could do. What it left out is let go. */
export function doing(group: Group, said: Readonly<Record<string, unknown>>): Doing {
  const unknown = Object.keys(said).find(name => !Object.hasOwn(group, name))
  if (unknown !== undefined) throw new TypeError(`The bot drives ${unknown}, which is not in its group`)
  const each = (action: Action, value: unknown): readonly (readonly [string, number | boolean])[] => {
    const { control } = action
    switch (control._tag) {
      case "Axis":
      case "Vector":
        return levels(action, (value ?? 0) as LevelOf<Action>).map(([{ id }, level]) => [id, scalar(Number(level), control.steps)])
      case "Button": return [[action.id, value === true]]
      default: return control satisfies never
    }
  }
  return Object.fromEntries(Object.entries(group).flatMap(([name, action]) => each(action, said[name])))
}

/** The messages that a bot sends, in place of every message its player would send. A frame has them by tag. */
export function sending(tags: Iterable<string>, messages: readonly Sent[]): Doing {
  const all = new Map([...tags].map((tag): [string, Schema.Json[]] => [tag, []]))
  for (const message of messages) {
    const { id, data } = message[said], sent = all.get(id)
    if (!sent) throw new TypeError(`The bot sends ${id}, which the game does not list in accepts`)
    sent.push(data)
  }
  return Object.fromEntries(all)
}

const none: readonly string[] = freeze([])

/**
 * The frames of a tick once the bots have their hands on the controls, and what each bot holds down now. They come in the
 * order in which they joined. The last one that wants an action has it, and for the others it stays up.
 */
function driven(sent: Readonly<Record<string, Frame>>, bots: readonly {
  readonly player: string
  readonly was: readonly string[]
  readonly doing: Doing | undefined
}[]): { readonly frames: Readonly<Record<string, Frame>>; readonly down: readonly (readonly string[])[] } {
  const taken = new Map<string, Record<string, Entry>>()
  const down = bots.toReversed().map(({ player, was, doing }) => {
    if (doing === undefined) return none
    const has = taken.get(player) ?? {}, holds: string[] = []
    taken.set(player, has)
    for (const [action, value] of Object.entries(doing)) {
      if (Object.hasOwn(has, action)) continue
      if (value === true) holds.push(action)
      has[action] = typeof value === "boolean" ? { held: value, pressed: value && !was.includes(action) } : value
    }
    return holds
  }).reverse()
  const frames = Object.fromEntries([...taken].map(([player, has]) => {
    const { actions, groups } = sent[player] ?? neutral, free = (action: string) => !Object.hasOwn(has, action)
    return [player, {
      // Events come in the order of the entries. A device may name a button that is up, and that must not change the order.
      actions: { ...Object.fromEntries(Object.entries(actions).filter(([action]) => free(action))), ...has },
      groups: groups.map(group => group.filter(free)).filter(({ length }) => length > 1)
    }]
  }))
  return { frames: { ...sent, ...frames }, down }
}

/**
 * Let the bots of a game do what they do in this tick. They see the match as the last tick left it, with who is here now,
 * and `Input.read` tells them what the devices of a player say. So all of them can be asked before anything happens.
 */
export const think = (tree: Tree, sent: Readonly<Record<string, Frame>>): Run<Readonly<Record<string, Frame>>> =>
  Effect.gen(function*() {
    const asked = []
    for (const { node, down, think: own, player = tree.players[0]?.id } of tree.bots()) {
      // The branch of somebody who has left ends in this tick.
      if (player === undefined || !tree.players.some(({ id }) => id === player)) continue
      const was = node.cells[down.at] as readonly string[]
      asked.push({ node, down, player, was, doing: (yield* within(node, () => own)) ?? undefined })
    }
    const { frames, down } = driven(sent, asked)
    for (const [i, { node, down: cell, was }] of asked.entries()) {
      const now = down[i]!
      if (!node.freed && (now.length !== was.length || now.some((action, at) => action !== was[at]))) yield* cell.set(now)
    }
    return frames
  })
