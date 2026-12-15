export type Amounts<K extends string> = { readonly [P in K]?: number }

export function positive(value: number) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError("Expected a positive safe integer")
  return value
}

/** Normalize by item id so equivalent requests always fill the same slots. */
export function entries<K extends string>(
  amounts: Amounts<K>, limit: (item: K) => number, times = 1
): readonly (readonly [K, number])[] {
  if (!amounts || typeof amounts !== "object" || Array.isArray(amounts)) throw new TypeError("Expected item quantities")
  return (Object.keys(amounts) as K[]).sort().map(item => {
    limit(item)
    return [item, positive(positive(amounts[item]!) * times)] as const
  })
}
