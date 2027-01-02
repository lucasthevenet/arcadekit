/** PROTOTYPE: what each viewer is told of the nodes of a commit. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { State } from "../internal/kernel/records.js"
import { type Live, Me } from "../internal/node/tree.js"
import { posesOf } from "../internal/page/poses.js"
import type { Info } from "../Player.js"
import { type Codec, codec } from "./codecs.js"
import type { Exposed } from "./projection.js"
import { type AnyNode, type AnyScene, rowOf } from "./scene.js"
import { type Rule, rulesOf, type See } from "./visible.js"

interface Kind { readonly type: AnyNode; readonly codec: Codec }
interface Scope { readonly by: Live; readonly rule: Rule; readonly kind: Kind; readonly members: Live[] }
interface Thing {
  readonly id: number
  readonly shape: unknown
  readonly owner: Info | undefined
  readonly place: unknown
  readonly values: Readonly<Record<string, unknown>>
  /** What is told of it, by what is held back. Viewers who know as much get the same. */
  readonly told: Map<string, Schema.Json>
}
interface Group { readonly kind: Kind; readonly see: See<unknown>; readonly only: readonly (readonly [string, See<unknown>])[]; readonly things: readonly Thing[] }

export function revealing(scene: AnyScene) {
  const kinds = new Map(scene.nodes.map((type): [string, Kind] => [type.key, { type, codec: codec(rowOf(type)) }]))
  const commits = new WeakMap<State, readonly Group[]>()

  function groupsOf(state: State): readonly Group[] {
    const known = commits.get(state)
    if (known) return known
    const { game } = state, tree = game.tree.lease(game), scopes: Scope[] = []
    const visit = (node: Live, around: ReadonlyMap<string, Scope>) => {
      if (node.freed) return
      const rules = rulesOf(node)
      if (rules) {
        const own = new Map(around)
        for (const [type, rule] of rules) {
          const kind = kinds.get(type)
          if (!kind) throw new TypeError(`${scene.key} does not list ${type}, so nobody can be shown one`)
          const scope = { by: node, rule, kind, members: [] }
          own.set(type, scope)
          scopes.push(scope)
        }
        around = own
      }
      around.get(node.kind.key)?.members.push(node)
      for (const child of node.children) visit(child, around)
    }
    visit(tree.root, new Map())
    const groups = scopes.map(({ by, rule, kind, members }): Group => {
      const { fields, place } = kind.type, names = Object.keys(fields), poses = place && posesOf(game, place.space)
      const all = members.map(({ shape }) => shape!.of)
      const ask = (when: Rule["when"]) => tree.read(by, () => when(all) as Effect.Effect<See<unknown>>)
      return {
        kind, see: ask(rule.when), only: rule.only.map(([name, when]) => [name, ask(when)] as const),
        things: members.map(node => ({
          id: node.id, shape: node.shape!.of, place: poses?.get(node.id)?.pose, told: new Map(),
          owner: Context.getOrUndefined(node.services as Context.Context<Me>, Me) as Info | undefined,
          values: tree.read(node, shape => Effect.all(Object.fromEntries(names.map(name => {
            const value = (shape as Record<string, unknown>)[name]
            return [name, Effect.isEffect(value) ? value as Effect.Effect<unknown> : Effect.succeed(value)]
          }))))
        }))
      }
    })
    commits.set(state, groups)
    return groups
  }

  /** For one machine. Its numbers for nodes are its own, because those of the game would count what it does not see. */
  return () => {
    const names = new Map<number, { readonly id: string; readonly by: Set<string | null> }>()
    let next = 1
    return (state: State, player: Info | null): Exposed => ({
      shared: null, owner: undefined,
      rows(_, take) {
        const whose = player && player.id, seen = new Set<number>()
        for (const { kind, see, only, things } of groupsOf(state)) {
          const sees = see(player), holds = only.map(([name, see]) => [name, see(player)] as const)
          for (const { id, shape, owner, place, values, told } of things) {
            const shown = { owner, known: names.get(id)?.by.has(whose) ?? false }
            if (sees(shape as never, shown) !== true) continue
            const held = holds.filter(([, gets]) => gets(shape as never, shown) !== true).map(([name]) => name)
            const mine = player !== null && owner?.id === player.id, how = `${mine}/${held.join("/")}`
            let row = told.get(how)
            if (row === undefined) {
              const fields = Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== undefined && !held.includes(name)))
              told.set(how, row = kind.codec.encode({
                node: kind.type.key, ...(mine && { mine: true }), ...(kind.type.place && { place }), fields
              }))
            }
            const name = names.get(id) ?? { id: String(next++), by: new Set() }
            names.set(id, name)
            name.by.add(whose)
            seen.add(id)
            take(name.id, row)
          }
        }
        // What comes back later is another one, as far as this machine can tell.
        for (const [id, { by }] of names) if (!seen.has(id) && by.delete(whose) && by.size === 0) names.delete(id)
      }
    })
  }
}
