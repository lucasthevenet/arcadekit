/** Which second of a device is heard at which moment, worked out from what a browser says now and then. It knows no browser. */

/** What a browser says of its device at one moment. All of it is in seconds. */
export interface Said {
  readonly now: number
  /** What the device has taken so far, `AudioContext.currentTime`. It goes up in steps of up to 23 ms. */
  readonly taken: number
  /** `AudioContext.getOutputTimestamp()`: at this moment, this second of the device left the speaker. */
  readonly stamp: { readonly heard: number; readonly at: number } | undefined
  /** How long after it was taken a second is heard, by `outputLatency`. */
  readonly latency: number
}
/** A device that lost some of its samples is late from then on, which half of these have to say. One alone is a mistake. */
const listens = 9
/** Seconds. A fast display asks more often than the device has something new to say. */
const apart = 0.01
/** Seconds. Nothing is heard before the device has taken it, so a stamp that says so is one of before a pause. */
const ahead = 0.03

export class Ear {
  /** The last answers, as the clock of the device less that of the page: for what it has taken, and for what is heard. */
  private looks: readonly { readonly taken: number; readonly heard: number | undefined }[] = []
  private last = -Infinity
  private offset: number | undefined
  /** Whether it is time for {@link listen}. */
  due = (now: number) => now - this.last >= apart
  listen({ now, taken, stamp, latency }: Said) {
    this.last = now
    const most = taken - now, said = stamp && stamp.at > 0 ? stamp.heard - stamp.at : undefined
    this.looks = [...this.looks, { taken: most, heard: said !== undefined && said <= most + ahead ? said : undefined }].slice(-listens)
    const stamps = this.looks.flatMap(({ heard }) => heard === undefined ? [] : [heard]).sort((a, b) => a - b)
    // Without a stamp: what it has taken goes up in steps, and the way to the speaker counts from the end of one.
    this.offset = stamps.length > 0 ? stamps[stamps.length >> 1] : Math.min(...this.looks.map(({ taken }) => taken)) - latency
  }
  /** The clock of the device has stood still, so what it was before says nothing. */
  forget() {
    this.looks = []
    this.last = -Infinity
    this.offset = undefined
  }
  /** The second of the device that is heard at this moment, or nothing before {@link listen}. */
  at(moment: number): number | undefined {
    return this.offset === undefined ? undefined : this.offset + moment
  }
}
