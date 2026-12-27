/** Where a clip is. It follows from when it started and how fast it went, so no voice has to be asked. In seconds. */
export class Cursor {
  private position = 0
  private since: number | undefined
  rate = 1
  get runs() {
    return this.since !== undefined
  }
  at(time: number) {
    return this.since === undefined ? this.position : this.position + Math.max(0, time - this.since) * this.rate
  }
  go(time: number) {
    this.since ??= time
  }
  hold(time: number) {
    this.position = this.at(time)
    this.since = undefined
  }
  /** Another rate from this time on. */
  turn(rate: number, time: number) {
    this.put(this.at(time), time)
    this.rate = rate
  }
  /** At this time it is there. */
  put(position: number, time: number) {
    this.position = position
    if (this.runs) this.since = time
  }
}
