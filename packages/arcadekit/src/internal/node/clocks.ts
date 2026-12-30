/** A node whose time goes at a pace of its own. */
import * as Effect from "effect/Effect"
import { jsonOf } from "../json.js"
import { cellOf } from "./cell.js"
import { Clock, type Scaled, timeAround, timeOf } from "./time.js"
import type { Live, Run } from "./tree.js"

/** Multiply how fast time goes for a node and all below it. It gives how fast that is, with every scale above it. */
export function scaledBy(node: Live, scale: Run<number> | number, tiers?: Scaled["tiers"]): Effect.Effect<number> {
  // It starts at the time around it, so it makes no difference what the node declared before this.
  const around = timeAround(node), time = timeOf(node)
  node.scaled ??= { cell: cellOf<Clock>(node, { at: around.now, since: node.tree.tick, pace: around.rate, every: 1, whose: 0, owed: 0, tier: 0, due: false }, jsonOf(Clock)).at, scale: 1, asked: [], asks: 0, next: 0 }
  if (Effect.isEffect(scale)) node.scaled.asked.push(scale)
  else node.scaled.scale *= scale
  if (tiers) node.scaled.tiers = tiers
  node.shows[node.scaled.cell] = (clock: Clock) => clock.pace
  // A tool names a cell by what the node offers of it.
  return node.reads[node.scaled.cell] = Effect.sync(() => time.rate)
}
