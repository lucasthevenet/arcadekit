/** How a node of a page opens a match, whatever the page gets to know of it. */
import * as Effect from "effect/Effect"
import type { Place } from "../../Session.js"
import { compiledOf, type Game } from "../kernel/game.js"
import { declare, planned } from "../kernel/session.js"
import { adopt, type Kind, type Live, Making } from "../node/tree.js"
import { hostOf } from "./host.js"
import type { Look } from "./driver.js"
import type { Following, Opened } from "./match.js"

export interface Asked extends Following {
  readonly at: Place
  readonly props?: unknown
}

function opened(node: Live, game: Game | undefined, look: Look | undefined, { at, props, playing }: Asked): Opened {
  const { _tag, ...place } = at, { length } = hostOf(node).seats
  if (!game) {
    if (_tag === "Here") throw new TypeError(`${look!.name} does not hold the rules of its game, so its match has to be in a room`)
    return { session: planned("online", { ...place, seats: length }), look }
  }
  // Not every seat of the page has to fit into the game when `playing` picks some, or when the room does.
  const chosen = _tag === "Room" || playing !== undefined
  const seats = chosen ? Math.min(length, compiledOf(game).players ?? length) : length
  return { ...declare(game, _tag === "Here" ? "local" : "online", { ...place, props, seats }), look }
}

/** Open a match as a child of this node. With a look the page knows only what that says, and without a game it has to be in a room. */
export const opening = (name: string, game: Game | undefined, asked: Asked, look?: Look) => adopt({
  key: "Session", make: () => Effect.map(Making, node => hostOf(node).hold(node, opened(node, game, look, asked), asked))
} satisfies Kind, name, {})
