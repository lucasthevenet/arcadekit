import type { Showing } from "../server/showing.js"
import type { Listing, Publisher } from "./model.js"
import { publisher } from "./publisher.js"
import { streamOf } from "./wire.js"

/** What one machine of a match is shown: a view for each of its players, or that of a spectator. */
export function showing(listing: Listing, match: string, rate: number): Showing {
  const sights = new Map<string | null, { readonly publisher: Publisher; shown: number }>()
  return {
    due(confirmed, players) {
      const eyes = players.length === 0 ? [null] : players
      for (const player of sights.keys()) if (!eyes.some(eye => eye === player)) sights.delete(player)
      return eyes.flatMap(player => {
        const sight = sights.get(player) ?? { publisher: publisher(listing, { match, player, rate }), shown: 0 }
        sights.set(player, sight)
        if (sight.shown >= confirmed.tick) return []
        const packet = sight.publisher.snapshot(confirmed)
        if (packet === undefined) return []
        sight.shown = confirmed.tick
        return [packet]
      })
    },
    hear(packet) {
      const stream = streamOf(packet)
      if (stream === undefined) return false
      // One of a player who has left is about nothing any more.
      for (const { publisher } of sights.values()) if (publisher.stream === stream) publisher.control(packet)
      return true
    }
  }
}
