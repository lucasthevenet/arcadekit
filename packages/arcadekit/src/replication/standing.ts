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
import type { AnyNode, AnyScene, Row } from "./scene.js"

const none = Object.freeze({}), born = Object.freeze({ tick: 0, random: 0 })

/** A node that holds what was told of one, and does nothing. */
const standIn = ({ key, fields, place }: AnyNode): Kind => ({
  key,
  make: () => Effect.map(Making, node => {
    if (place) placeOf(node, place.space, place.space.identity, true)
    return Object.fromEntries(Object.keys(fields).map(name => [name, cellOf<unknown>(node, null).get]))
  })
})

export function standing(scene: AnyScene, show: ReturnType<typeof presenting>): ReturnType<typeof presenting> {
  const kinds = scene.nodes.map((type, i) => {
    const of = standIn(type), name = type.key.replaceAll("/", ".")
    const group: Kind = {
      key: `Replica/${type.key}`, of,
      make: () => Effect.map(Making, holder => { holder.join = (props, whose) => holder.tree.mount(of, "#", props, holder, whose) })
    }
    const { key, place, fields } = type
    return { key, place, names: Object.keys(fields), group, name, id: i + 2 }
  })
  const root: Kind = {
    key: `Replica/${scene.key}`, make: () => Effect.forEach(kinds, ({ group, name }) => adopt<void>(group, name, none), { discard: true })
  }
  const tree = opened(root, none, Context.empty(), { dt: 1 / 60, ...born }), first = kinds.length + 1
  type Told = { readonly row: Row; readonly player: Info | null }
  let kept = new Map<string, { readonly told: readonly Told[]; readonly saved: Saved }>()

  function savedOf(id: string, told: readonly Told[]): Saved {
    const had = kept.get(id)
    if (had && had.told.length === told.length && told.every(({ row, player }, i) => row === had.told[i]!.row && player?.id === had.told[i]!.player?.id)) return had.saved
    const { key, names, place } = kinds.find(({ key }) => key === told[0]!.row.node)!, own = told.find(({ row }) => row.mine)
    // Players at one machine may know different things of one node.
    const fields: Record<string, unknown> = Object.assign({}, ...told.map(({ row }) => row.fields))
    return Object.freeze({
      id: first + Number(id), type: key, name: "#", props: none, children: [], born: Object.freeze({ tick: 0, random: Number(id) }),
      cells: Object.freeze([...place ? [told[0]!.row.place] : [], ...names.map(name => fields[name])]),
      ...(own && { owner: Object.freeze({ id: own.player!.id, slot: own.player!.slot }) as Owner })
    })
  }

  function commit(known: Known): View<unknown> {
    const views = known.model as readonly Seen<Any>[], told = new Map<string, Told[]>()
    for (const { entities, player } of views) for (const { id, value } of entities as readonly { readonly id: string; readonly value: Row }[]) {
      const one = { row: value, player }
      if (told.get(id)?.push(one) === undefined) told.set(id, [one])
    }
    kept = new Map([...told].map(([id, told]) => [id, { told, saved: savedOf(id, told) }]))
    const all = [...kept.values()].map(({ saved }) => saved).sort((a, b) => a.id - b.id)
    return new View<unknown>(tree, Object.freeze({
      tick: known.tick, dt: tree.dt, next: first + 1, random: 0, servers: none,
      players: views.flatMap(({ player }) => player ? [{ ...player, here: true }] : []),
      root: Object.freeze({
        id: 1, type: root.key, name: root.key, props: none, cells: [], born,
        children: kinds.map(({ key, group, name, id }) =>
          ({ id, type: group.key, name, props: none, cells: [], children: all.filter(({ type }) => type === key) }))
      })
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
