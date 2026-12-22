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
