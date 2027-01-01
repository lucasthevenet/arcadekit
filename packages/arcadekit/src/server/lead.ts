/**
 * Which tick the room is at, on a machine that is told of fewer than all of them. The beats of this machine say how much
 * time went by, and the packets how far ahead of those the room is. One that was on its way for long, or that a slow page
 * took late, says too little. So the one that says the most counts, of those that came lately.
 */
export function following(hz: number) {
  // Packets by the beat they were taken in, each one ahead by less than the one before, so the first says the most.
  const came: { readonly beat: number; readonly ahead: number }[] = []
  let beats = 0, told = 0
  return {
    beat() { beats++ },
    /** A packet of this tick came, of a room that says something at least every `apart` ticks. */
    hear(tick: number, apart: number) {
      told = tick
      const ahead = tick - beats
      while (came.length > 0 && came.at(-1)!.ahead <= ahead) came.pop()
      came.push({ beat: beats, ahead })
      while (came[0]!.beat < beats - Math.max(hz / 4, 2 * apart)) came.shift()
    },
    /** A room can stand still, so it is never taken to be much further than it can be by the time of the next packet. */
    at(apart: number) {
      return Math.max(told, Math.min(beats + (came[0]?.ahead ?? 0), told + beyond(apart)))
    }
  }
}
/** How many ticks more than one a slow page runs in one go. */
const slowest = 2
/** How many ticks past the last one that it was told of a machine takes the room to be at most. */
export const beyond = (apart: number) => Math.min(2 * (apart - 1), apart + slowest)

/**
 * Measure the prediction lead that lands this player's input before the authority confirms its tick.
 * A trip is the number of ticks the authority confirmed between a packet leaving the client and arriving.
 */
export function lead(hz: number, maxPrediction: number) {
  // The client's confirmed tick when it stepped each tick the authority has not reported hearing yet.
  const sent: { readonly tick: number; readonly confirmed: number }[] = []
  // Samples by confirmed tick with strictly decreasing trips, so the first is the window's maximum.
  const trips: { readonly tick: number; readonly trip: number }[] = []
  const records = 4 * maxPrediction
  let horizon = 0
  return {
    stepped(tick: number, confirmed: number) {
      if (tick <= horizon) return
      sent.push({ tick, confirmed })
      if (sent.length > records) sent.shift()
    },
    /** Read the input horizon reported by the committed frame for `tick`. Silence measures nothing. */
    heard(tick: number, heard: number) {
      if (heard <= horizon) return
      horizon = heard
      // A lost packet predating a renderer stall cannot measure the acknowledged trip.
      const sample = sent.find(record => record.tick === heard)
      if (sample) {
        const trip = tick - sample.confirmed
        while (trips.length && trips.at(-1)!.trip <= trip) trips.pop()
        trips.push({ tick, trip })
        while (trips[0]!.tick <= tick - 2 * hz) trips.shift()
      }
      const stale = sent.findIndex(record => record.tick > heard)
      sent.splice(0, stale === -1 ? sent.length : stale)
    },
    /** One tick of margin and one for a host that steps around the lead. */
    get value() {
      return Math.min(maxPrediction, (trips[0]?.trip ?? 0) + 2)
    }
  }
}
