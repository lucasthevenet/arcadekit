import type * as Component from "../Component.js"
import type * as Query from "../Query.js"
import type * as Resource from "../Resource.js"
import type * as System from "../System.js"

/** Every query a system declares, named or not. */
export function queriesOf({ query, queries = {} }: System.Spec): readonly Query.Query[] {
  return [...query ? [query] : [], ...Object.values(queries)]
}

/** What a system may write. A component that several of its queries write counts once. */
export function writesOf(spec: System.Spec): ReadonlySet<Component.Any | Resource.Any> {
  return new Set([...queriesOf(spec).flatMap(query => Object.values(query.write)), ...Object.values(spec.write ?? {})])
}

const used = (query: Query.Query) => [...Object.values(query.read), ...Object.values(query.write)]

/** No entity matches both queries when one excludes what the other requires. */
function disjoint(a: Query.Query, b: Query.Query) {
  const excludes = (one: Query.Query, other: Query.Query) =>
    one.without.some(component => other.with.includes(component) || used(other).includes(component))
  return excludes(a, b) || excludes(b, a)
}

/** A component that one query writes and the other uses, on an entity that both can match. */
export function contested(a: Query.Query, b: Query.Query): Component.Any | undefined {
  if (disjoint(a, b)) return
  return Object.values(a.write).find(component => used(b).includes(component)) ??
    Object.values(b.write).find(component => used(a).includes(component))
}
