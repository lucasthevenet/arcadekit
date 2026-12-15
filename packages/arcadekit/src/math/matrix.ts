import * as Option from "effect/Option"
import { finite } from "./internal.js"

type Matrix = readonly number[]

/** Every public matrix is an owned, frozen tuple in column-major order. */
export function matrix<M extends Matrix>(size: number, values: number[]): M {
  if (values.length !== size * size) throw new TypeError("Invalid matrix dimensions")
  for (let i = 0; i < values.length; i++) values[i] = finite(values[i]!)
  return Object.freeze(values) as M
}

export function product<M extends Matrix>(n: number, a: M, b: M): M {
  const values: number[] = []
  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) {
      let x = 0
      for (let i = 0; i < n; i++) x += a[i * n + r]! * b[c * n + i]!
      values.push(x)
    }
  }
  return matrix(n, values)
}

export function transpose<M extends Matrix>(n: number, m: M): M {
  return matrix(n, m.map((_, i) => m[(i % n) * n + Math.floor(i / n)]!))
}

/** Gauss-Jordan elimination with partial pivoting. Never return a non-finite inverse. */
export function inverse<M extends Matrix>(n: number, m: M): Option.Option<M> {
  const rows = Array.from({ length: n }, (_, r) =>
    Array.from({ length: 2 * n }, (_, c) => c < n ? m[c * n + r]! : Number(r === c - n)))
  for (let c = 0; c < n; c++) {
    let best = c
    for (let r = c + 1; r < n; r++) {
      if (Math.abs(rows[r]![c]!) > Math.abs(rows[best]![c]!)) best = r
    }
    const pivot = rows[best]!
    const divisor = pivot[c]!
    if (divisor === 0 || !Number.isFinite(divisor)) return Option.none()
    rows[best] = rows[c]!
    rows[c] = pivot
    for (let j = c; j < n * 2; j++) pivot[j] = pivot[j]! / divisor
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const row = rows[r]!
      const factor = row[c]!
      if (factor === 0) continue
      for (let j = c; j < n * 2; j++) row[j] = row[j]! - factor * pivot[j]!
    }
  }
  const values = m.map((_, i) => rows[i % n]![n + Math.floor(i / n)]!)
  return values.every(Number.isFinite) ? Option.some(matrix<M>(n, values)) : Option.none()
}
