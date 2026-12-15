import type * as Result from "effect/Result"
import * as Schema from "effect/Schema"
import type * as Inventory from "./Inventory.js"
import { entries, type Amounts } from "./quantities.js"

export type Recipe<K extends string> = Inventory.Exchange<K>

export interface Book<N extends string, K extends string, R extends string> {
  readonly recipes: readonly R[]
  readonly recipe: Schema.Codec<R>
  readonly get: (recipe: R) => Recipe<K>
  readonly craft: (state: Inventory.State<N, K>, recipe: R, batches?: number) =>
    Result.Result<Inventory.State<N, K>, Inventory.Failure<K>>
}

/** Compile a fixed set of recipes. A batch spends all inputs before adding any output. */
export function define<N extends string, K extends string, const R extends string>(
  inventory: Inventory.Definition<N, K>,
  rules: { readonly [P in R]: Recipe<NoInfer<K>> }
): Book<N, K, R> {
  const recipes = Object.freeze((Object.keys(rules) as R[]).sort())
  if (!recipes.length || recipes.some(id => !id.trim())) throw new TypeError("Expected named recipes")
  const table = new Map<R, Recipe<K>>()
  function ingredients(amounts: Amounts<K>) {
    const pairs = entries(amounts, inventory.limit)
    if (!pairs.length) throw new TypeError("Expected nonempty recipe quantities")
    return Object.freeze(Object.fromEntries(pairs)) as Amounts<K>
  }
  for (const id of recipes) {
    const { take, give, keep } = rules[id]
    table.set(id, Object.freeze({
      take: ingredients(take), give: ingredients(give),
      ...(keep === undefined ? {} : { keep: ingredients(keep) })
    }))
  }
  function get(id: R) {
    const recipe = table.get(id)
    if (!recipe) throw new TypeError(`Unknown recipe ${id}`)
    return recipe
  }
  return Object.freeze({
    recipes, recipe: Schema.Literals(recipes), get,
    craft: (state: Inventory.State<N, K>, id: R, batches = 1) => inventory.exchange(state, get(id), batches)
  })
}
