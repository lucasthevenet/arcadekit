const { ceil, floor, fround, max, min } = Math

/** The first numbers say where the cells begin, how wide one is and how many there are along each side. */
export const head = 9
/** A graphics card rounds, so it may find a place in the next cell. The more cells there are, the further it can be off. */
const slack = (many: number) => 1e-3 + many * 1e-6

/**
 * Cut the world into cells and list the rows that reach into each, for `sum`. The cells at the rim go on without an end.
 * Behind the head it says for each cell where its rows begin, and then come the numbers of the rows.
 *
 * `at` and `reach` are where a row has them, and `wide` is how many numbers a row is.
 */
export function cellsOf(rows: Float32Array, count: number, wide: number, at: number, reach: number) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], shining: number[] = []
  let sum = 0
  for (let row = 0; row < count; row++) {
    const far = min(rows[row * wide + reach]!, 1e9)
    if (!(far > 0 && [0, 1, 2].every(axis => Number.isFinite(rows[row * wide + at + axis])))) continue
    shining.push(row)
    sum += far
    for (let axis = 0; axis < 3; axis++) {
      const middle = rows[row * wide + at + axis]!
      low[axis] = min(low[axis]!, middle)
      high[axis] = max(high[axis]!, middle)
    }
  }
  if (!shining.length) return new Uint32Array(head + 1).fill(head + 1, head)

  // About as wide as a row reaches, and wider where a few rows are far apart, so that empty cells never take much room.
  let side = sum / shining.length
  // One row that reaches further than the others would make all cells wide, so the rim does not follow it.
  for (let axis = 0; axis < 3; axis++) {
    low[axis]! -= side
    high[axis]! += side
  }
  const most = 64 + 16 * shining.length
  const cut = () => low.map((from, axis) => max(1, ceil((high[axis]! - from) / side)))
  let many = cut()
  while (many[0]! * many[1]! * many[2]! > most) {
    side *= 1.25
    many = cut()
  }
  const total = many[0]! * many[1]! * many[2]!
  const start = low.map(fround), size = low.map((from, axis) => fround((high[axis]! - from) / many[axis]! * 1.0001) || 1)

  const from = [0, 0, 0], to = [0, 0, 0]
  const visit = (each: (cell: number, row: number) => void) => {
    for (const row of shining) {
      const far = min(rows[row * wide + reach]!, 1e9)
      for (let axis = 0; axis < 3; axis++) {
        const middle = rows[row * wide + at + axis]! - start[axis]!, more = slack(many[axis]!)
        from[axis] = max(0, floor((middle - far) / size[axis]! - more))
        to[axis] = min(many[axis]! - 1, floor((middle + far) / size[axis]! + more))
      }
      for (let z = from[2]!; z <= to[2]!; z++) {
        for (let y = from[1]!; y <= to[1]!; y++) {
          for (let x = from[0]!; x <= to[0]!; x++) each(x + many[0]! * (y + many[1]! * z), row)
        }
      }
    }
  }
  const next = new Uint32Array(total)
  visit(cell => { next[cell]!++ })
  const entries = next.reduce((sum, n) => sum + n, 0), cells = new Uint32Array(head + total + 1 + entries)
  new Float32Array(cells.buffer).set([...start, ...size])
  cells.set(many, 6)
  let end = head + total + 1
  for (let cell = 0; cell < total; cell++) {
    cells[head + cell] = end
    end += next[cell]!
    next[cell] = cells[head + cell]!
  }
  cells[head + total] = end
  visit((cell, row) => { cells[next[cell]!++] = row })
  return cells
}
