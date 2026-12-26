import * as Schema from "effect/Schema"
import type { Group } from "../../input/actions.js"
import * as Player from "../../Player.js"
import * as Component from "../Component.js"
import { callable } from "./part.js"
import { hasRule, type Layout, partOf, Rule } from "./spec.js"

const whose = Schema.Union([Schema.Literal("anyone"), Player.Id])

/**
 * Whose an entity is: one player, or `"anyone"`. Every rule calls it `owner`, and so do a row and a spawn.
 *
 * A kind of entity has it without a list when one of its rules hears `input`, because that rule hears its owner. Any other
 * kind lists it in `has`, such as a bullet that remembers who shot it. A rule with `input` has `$.owner` as it is. Another
 * one reads it as it reads any part.
 *
 * A rule that lists it in `write` can give the entity to another player, and input follows at once. `"anyone"` hears every
 * player.
 *
 * @example
 * ```ts
 * import { Component, Entity, Field, System } from "arcadekit"
 *
 * const Position = Component.make("Position", { x: Field.f32() })
 * const Flag = Entity.make("Flag", { has: [Position, Entity.Owner("anyone")] })
 * const Soldier = Entity.make("Soldier", { has: [Position, Entity.Owner] })
 *
 * // A flag belongs to whoever touched it last.
 * export const Capture = System.make("Capture", {
 *   queries: { flags: { read: [Position], write: [Entity.Owner], with: [Flag] }, soldiers: Soldier },
 *   step: ({ queries }) => queries.soldiers.forEach(soldier => {
 *     queries.flags.forEach(flag => {
 *       if (Math.abs(flag.position.x - soldier.position.x) < 1) flag.owner = soldier.owner
 *     })
 *   })
 * })
 * ```
 *
 * @since 1.0.0-alpha.4
 */
export const Owner: Component.Single<"Entity.Owner", Schema.Union<readonly [Schema.Literal<"anyone">, typeof Player.Id]>> = Object.freeze(Object.assign(
  callable({ kind: "Value", name: "Entity.Owner", schema: whose } as const),
  { as: (other: string) => Component.value(other as "Other", whose) }
)) as never

/** The parts of a kind, and its owner after them when a rule that it has or can have hears a player. */
export function owned(has: Layout, can: Layout, input: Group = {}): Layout {
  const inputs = [input, ...[...has, ...can].map(partOf).filter(hasRule).map(part => part[Rule].input)]
  if (inputs.every(group => Object.keys(group).length === 0) || has.some(given => partOf(given) === Owner)) return has
  return [...has, Owner]
}
