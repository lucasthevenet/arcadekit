/** PROTOTYPE: what each viewer is told of the nodes of a commit. */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { State } from "../internal/kernel/records.js"
import { type Live, Me, pathOf } from "../internal/node/tree.js"
import type { Info } from "../Player.js"
import { type Codec, codec } from "./codecs.js"
import type { Exposed } from "./projection.js"
import { type AnyNode, fieldsOf, rowOf, type Scene } from "./scene.js"
import { everybody, type Rule, ruleOf, type See } from "./visible.js"

interface Kind { readonly type: AnyNode; readonly names: readonly string[]; readonly codec: Codec }
interface Scope { readonly by: Live; readonly rule: Rule; readonly kind: Kind; readonly members: { readonly node: Live; readonly above: number | undefined }[] }
interface Thing {
  readonly id: number
  /** The closest node above it that somebody has to see first. */
  readonly above: number | undefined
  readonly shape: unknown
  readonly owner: Info | undefined
  readonly values: Readonly<Record<string, unknown>>
  /** What is told of it, by what is held back. Viewers who know as much get the same. */
  readonly told: Map<string, Schema.Json>
}
interface Group { readonly kind: Kind; readonly see: See<unknown>; readonly only: readonly (readonly [string, See<unknown>])[]; readonly things: readonly Thing[] }

/** What a match says of itself is for everybody who is in it or watches. */
const open: Rule = { when: everybody, only: [] }

export function revealing(scene: Scene) {
  const kinds = new Map(scene.nodes.map((type): [string, Kind] => [type.key, { type, names: fieldsOf(type).map(([name]) => name), codec: codec(rowOf(type)) }]))
  const commits = new WeakMap<State, readonly Group[]>()

  function scopesOf(root: Live): readonly Scope[] {
    const scopes: Scope[] = []
    /** `around` is the rule of the group that it is a member of. */
    const visit = (node: Live, above: number | undefined, around?: Scope) => {
      if (node.freed) return
      const { key } = node.join ? node.kind.of! : node.kind, kind = kinds.get(key), rule = ruleOf(node) ?? (node === root ? open : undefined)
      if (rule && !kind) throw new TypeError(`${pathOf(node)} says who sees ${key}, which the contract of ${scene.key} does not have`)
      const scope: Scope | undefined = rule ? { by: node.parent ?? node, rule, kind: kind!, members: [] } : around
      // What a contract has and no rule is for would be missing on every page, and nobody would know why.
      if (kind && !scope) throw new TypeError(`The contract of ${scene.key} has ${key}, and nothing says who sees ${pathOf(node)}`)
      if (rule) scopes.push(scope!)
      if (node.join) for (const child of node.children) visit(child, above, scope)
      else {
        scope?.members.push({ node, above })
        for (const child of node.children) visit(child, scope ? node.id : above)
      }
    }
    visit(root, undefined)
    return scopes
  }

  /** Those of a node come after the one that it is in. */
  function groupsOf(state: State): readonly Group[] {
    const known = commits.get(state)
    if (known) return known
    const { game } = state, tree = game.tree.lease(game)
    const groups = scopesOf(tree.root).map(({ by, rule, kind, members }): Group => {
      const all = members.map(({ node }) => node.shape!.of)
      const ask = (when: Rule["when"]) => tree.read(by, () => when(all) as Effect.Effect<See<unknown>>)
      return {
        kind, see: ask(rule.when), only: rule.only.map(([name, when]) => [name, ask(when)] as const),
        things: members.map(({ node, above }) => ({
          id: node.id, above, shape: node.shape!.of, told: new Map(),
          owner: Context.getOrUndefined(node.services as Context.Context<Me>, Me) as Info | undefined,
          values: kind.names.length === 0 ? {} : tree.read(node, shape =>
            Effect.all(Object.fromEntries(kind.names.map(name => [name, (shape as Record<string, Effect.Effect<unknown>>)[name]!]))))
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
          for (const { id, above, shape, owner, values, told } of things) {
            if (above !== undefined && !seen.has(above)) continue
            const shown = { owner, known: names.get(id)?.by.has(whose) ?? false }
            if (sees(shape as never, shown) !== true) continue
            const held = holds.filter(([, gets]) => gets(shape as never, shown) !== true).map(([name]) => name)
            const mine = player !== null && owner?.id === player.id, how = `${mine}/${held.join("/")}`
            let row = told.get(how)
            if (row === undefined) {
              const fields = Object.fromEntries(Object.entries(values).filter(([name, value]) => value !== undefined && !held.includes(name)))
              told.set(how, row = kind.codec.encode({
                node: kind.type.key, ...(mine && { mine: true }), fields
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
