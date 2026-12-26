/**
 * What a room would send its peers of a match, for the machine that runs the match itself. Every view goes through the
 * codecs of its contract, so a screen that works at home is shown the very same in a room.
 */
import type { State } from "../internal/kernel/records.js"
import type { Publisher, View } from "./model.js"
import { receiver, type Receiver } from "./receiver.js"
import type { Projector } from "./session.js"

type Shown = View<unknown, unknown, unknown>

export function mirror({ bind, view: contract }: Projector<unknown>, match: string) {
  const plan = bind("")
  let sights = new Map<string | null, { readonly publisher: Publisher<State>; readonly decoder: Receiver<unknown, unknown, unknown> }>()
  let views: readonly Shown[] = []
  let last = -1
  /** The newest view of each of these players who has one, or that of a spectator when there are none. */
  return (state: State, players: readonly string[]): readonly Shown[] => {
    const eyes = players.length === 0 ? [null] : players
    const same = eyes.length === sights.size && eyes.every(player => sights.has(player))
    if (same && state.tick === last) return views
    sights = new Map(eyes.map(player => [player, sights.get(player) ?? {
      publisher: plan.open(match, player), decoder: receiver(contract, { player, match, signature: "" })
    }]))
    for (const { publisher, decoder } of sights.values()) {
      if (decoder.latest !== undefined && decoder.latest.tick >= state.tick) continue
      const packet = publisher.snapshot(state)
      if (packet !== undefined) publisher.control(decoder.receive(packet).reply)
    }
    last = state.tick
    return views = Array.from(sights.values()).flatMap(({ decoder }) => decoder.latest ?? [])
  }
}
