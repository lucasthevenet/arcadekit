/** Select just the values displayed by a HUD. Comparisons happen outside the simulation. */
export function struct<M, A extends object>(
  fields: { readonly [K in keyof A]: (model: M) => A[K] } & Readonly<Record<string, (model: M) => unknown>>
) {
  const pairs = Object.entries<(model: M) => unknown>(fields)
  return (model: M): Readonly<A> =>
    Object.freeze(Object.fromEntries(pairs.map(([key, read]) => [key, read(model)]))) as Readonly<A>
}
