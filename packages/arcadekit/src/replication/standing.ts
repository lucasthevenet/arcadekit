/**
 * PROTOTYPE: the nodes that a page is told of, as a commit of a game. Each has the fields of its contract and where it is,
 * and no rules, so what follows the nodes of a game follows these and cannot tell.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type { Known, Sight } from "../internal/page/driver.js"
import { cellOf } from "../internal/node/cell.js"
import { placeOf } from "../internal/node/place.js"
import { adopt, type Kind, Making, opened, type Owner, type Saved, View } from "../internal/node/tree.js"
import type { Info } from "../Player.js"
import type { Any, View as Seen } from "./contract.js"
import type { presenting } from "./presentation.js"
import { type AnyNode, fieldsOf, type Row, type Scene, spaceOf, within } from "./scene.js"

const none = Object.freeze({}), born = Object.freeze({ tick: 0, random: 0 })

/** What holds all nodes of one contract that are in the same one. */
interface Holder { readonly name: string; readonly of: Stand; readonly kind: Kind }
/** A node that holds what was told of one, with those in it, and does nothing. */
interface Stand { readonly kind: Kind; readonly names: readonly string[]; readonly holders: readonly Holder[] }

const holding = (kind: Kind) => `Replica/${kind.key}`
const hold = (holders: readonly Holder[]) => Effect.forEach(holders, ({ kind, name }) => adopt<void>(kind, name, none), { discard: true })

function standsOf(nodes: readonly AnyNode[]) {
  const stands = new Map<string, Stand>()
  const standOf = (type: AnyNode): Stand => {
    const had = stands.get(type.key)
    if (had) return had
    const holders: Holder[] = [], fields = fieldsOf(type)
    const kind: Kind = {
      key: type.key,
      make: () => Effect.flatMap(Making, node => {
        const offers = Object.fromEntries(fields.map(([name, field]) => {
          const space = spaceOf(field)
          return [name, (space ? placeOf(node, space, space.identity, false) : cellOf<unknown>(node, null)).get]
        }))
        return Effect.as(hold(holders), offers)
      })
    }
    const stand = { kind, names: fields.map(([name]) => name), holders }
    stands.set(type.key, stand)
    for (const one of within(type)) holders.push(holderOf(standOf(one)))
    return stand
  }
  return nodes.map(standOf)
}
const holderOf = (of: Stand): Holder => ({
  of, name: of.kind.key.replaceAll("/", "."),
  kind: {
    key: holding(of.kind), of: of.kind,
    make: () => Effect.map(Making, holder => { holder.join = (props, whose) => holder.tree.mount(of.kind, "#", props, holder, whose) })
  }
})

export function standing(scene: Scene, show: ReturnType<typeof presenting>): ReturnType<typeof presenting> {
  const stands = standsOf(scene.nodes), byKey = new Map(stands.map(stand => [stand.kind.key, stand])), holders = stands.map(holderOf)
  const root: Kind = { key: holding({ key: scene.key } as Kind), make: () => hold(holders) }
  const tree = opened(root, none, Context.empty(), { dt: 1 / 60, ...born })
  // A node and what holds those in it get numbers of their own, which follow from the one it is told by.
  const first = holders.length + 2, step = 1 + Math.max(0, ...stands.map(({ holders }) => holders.length))
  type Told = { readonly row: Row; readonly player: Info | null }
  interface Kept { readonly told: readonly Told[]; readonly inside: readonly Saved[]; readonly saved: Saved }
  let kept = new Map<string, Kept>()

  const held = (holders: readonly Holder[], from: number, inside: readonly Saved[]): Saved[] => holders.map(({ kind, name, of }, i) =>
    ({ id: from + i, type: kind.key, name, props: none, cells: [], children: inside.filter(({ type }) => type === of.kind.key) }))

  function keep(id: string, told: readonly Told[], inside: readonly Saved[]): Kept {
    const had = kept.get(id)
    if (had && had.told.length === told.length && told.every(({ row, player }, i) => row === had.told[i]!.row && player?.id === had.told[i]!.player?.id)
      && had.inside.length === inside.length && inside.every((one, i) => one === had.inside[i])) return had
    const { kind, names, holders } = byKey.get(told[0]!.row.node)!, own = told.find(({ row }) => row.mine), number = first + Number(id) * step
    // Players at one machine may know different things of one node.
    const fields: Record<string, unknown> = Object.assign({}, ...told.map(({ row }) => row.fields))
    return { told, inside, saved: Object.freeze({
      id: number, type: kind.key, name: "#", props: none, children: held(holders, number + 1, inside),
      born: Object.freeze({ tick: 0, random: Number(id) }), cells: Object.freeze(names.map(name => fields[name])),
      ...(own && { owner: Object.freeze({ id: own.player!.id, slot: own.player!.slot }) as Owner })
    }) }
  }

  function commit(known: Known): View<unknown> {
    const views = known.model as readonly Seen<Any>[], told = new Map<string, Told[]>(), inside = new Map<string | undefined, string[]>()
    for (const { entities, player } of views) for (const { id, value } of entities as readonly { readonly id: string; readonly value: Row }[]) {
      // This page does not draw those.
      if (!byKey.has(value.node)) continue
      const one = { row: value, player }, had = told.get(id)
      if (had) {
        had.push(one)
        continue
      }
      told.set(id, [one])
      const siblings = inside.get(value.in)
      if (siblings) siblings.push(id)
      else inside.set(value.in, [id])
    }
    const next = new Map<string, Kept>()
    const within = (above: string | undefined): readonly Saved[] => (inside.get(above) ?? []).sort((a, b) => Number(a) - Number(b)).map(id => {
      const one = keep(id, told.get(id)!, within(id))
      next.set(id, one)
      return one.saved
    })
    const all = within(undefined)
    kept = next
    return new View<unknown>(tree, Object.freeze({
      tick: known.tick, dt: tree.dt, next: first + 1, random: 0, servers: none,
      players: views.flatMap(({ player }) => player ? [{ ...player, here: true }] : []),
      root: Object.freeze({ id: 1, type: root.key, name: root.key, props: none, cells: [], born, children: held(holders, 2, all) })
    }))
  }

  const made = new WeakMap<Known, Known>()
  const withNodes = (known: Known): Known => {
    const found = made.get(known) ?? { ...known, game: commit(known) }
    made.set(known, found)
    return found
  }
  let last: Sight | undefined, answer: Sight | undefined
  return views => {
    const sight = show(views)
    if (sight === last) return answer!
    last = sight
    const confirmed = withNodes(sight.confirmed)
    return answer = { ...sight, confirmed, now: sight.now === sight.confirmed ? confirmed : withNodes(sight.now) }
  }
}
