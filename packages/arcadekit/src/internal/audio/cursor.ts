/** For how many seconds it is known where a clip was. A press is told up to 8 ticks late, and what is heard is older still. */
const memory = 2

/** From this time on it was there and went this fast. */
interface Piece {
  readonly from: number
  readonly at: number
  readonly speed: number
}

/**
 * Where a clip is, and where it was a moment ago, which is what the player still hears. It follows from when it started
 * and how fast it went, so no voice has to be asked. In seconds.
 */
export class Cursor {
  /** In the order in which they begin. For any time the last one that had begun by then counts. */
  private pieces: readonly Piece[] = [{ from: -Infinity, at: 0, speed: 0 }]
  runs = false
  rate = 1
  at(time: number) {
    const { from, at, speed } = this.pieces.findLast(it => it.from <= time) ?? this.pieces[0]!
    return speed === 0 ? at : at + Math.max(0, time - from) * speed
  }
  private change(time: number, at = this.at(time)) {
    const first = this.pieces.findLastIndex(it => it.from <= time - memory)
    // What was to begin from this time on never does. The clock of a locked device stands still, so there this keeps it short.
    const before = this.pieces.slice(Math.max(0, first)).filter(it => it.from < time)
    this.pieces = [...before, { from: time, at, speed: this.runs ? this.rate : 0 }]
  }
  go(time: number) {
    if (this.runs) return
    this.runs = true
    this.change(time)
  }
  hold(time: number) {
    if (!this.runs) return
    this.runs = false
    this.change(time)
  }
  /** Another rate from this time on. */
  turn(rate: number, time: number) {
    this.rate = rate
    if (this.runs) this.change(time)
  }
  /** At this time it is there. */
  put(position: number, time: number) {
    this.change(time, position)
  }
}
