import { layout as define } from "./layout.js"
import type { Layout, State } from "../Input.js"
import type { Bindings } from "./bindings.js"

export type SeatLayout<P extends string, L extends Layout> = {
  readonly [K in keyof L["controls"] & string as `${P}.${K}`]: L["controls"][K]
}

/** Share one layout between local players. Flat names keep replay, ECS and wire formats unchanged. */
export function seats<const P extends string, const L extends Layout>(players: readonly P[], controls: L) {
  const order = Object.freeze([...players])
  if (!order.length || order.some(p => !p.trim() || p.includes(".")) || new Set(order).size !== order.length) {
    throw new TypeError("Expected unique seat names without dots")
  }
  type Combined = Layout<SeatLayout<P, L>>
  const entries = Object.entries(controls.controls)
  const layout = define(Object.fromEntries(order.flatMap(p =>
    entries.map(([name, control]) => [`${p}.${name}`, control]))) as SeatLayout<P, L>)

  function bindings(byPlayer: Readonly<Partial<Record<P, Bindings<L>>>>): Bindings<Combined> {
    return Object.freeze(Object.fromEntries(order.flatMap(p =>
      Object.entries(byPlayer[p] ?? {}).map(([name, binding]) => [`${p}.${name}`, binding])))) as Bindings<Combined>
  }

  function read(input: State<Combined>, player: P): State<L> {
    if (!order.includes(player)) throw new TypeError(`Unknown seat ${player}`)
    return Object.freeze(Object.fromEntries(entries.map(([name]) =>
      [name, input[`${player}.${name}` as keyof Combined["controls"]]]))) as unknown as State<L>
  }

  return Object.freeze({ players: order, layout, bindings, read })
}
