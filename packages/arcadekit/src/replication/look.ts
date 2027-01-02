/** How a page looks at a match that it is only shown. In a room it is sent the views, and at home it makes the same ones itself. */
import type { State } from "../internal/kernel/records.js"
import type { Look, Sight } from "../internal/page/driver.js"
import type { FromPlayer } from "../Message.js"
import type { Listing, Publisher } from "./model.js"
import { receive } from "./peer.js"
import { receiver, type Receiver } from "./receiver.js"
import { asking, type Projector } from "./session.js"
import { staging } from "./stage.js"

/**
 * What a room would send of a match, for the machine that runs the match itself. Every view goes through the codecs of its
 * contracts, so a page that works at home is shown the very same in a room.
 */
function mirror({ bind, view }: Projector<unknown>) {
  const plan = bind(), match = "here", stage = staging(view)
  let sights = new Map<string | null, { readonly publisher: Publisher; readonly decoder: Receiver }>()
  return (state: State, players: readonly string[]): Sight => {
    const eyes = players.length === 0 ? [null] : players
    sights = new Map(eyes.map(player => [player, sights.get(player) ?? {
      publisher: plan.open(match, player), decoder: receiver(view, { player, match })
    }]))
    for (const { publisher, decoder } of sights.values()) {
      if (decoder.latest !== undefined && decoder.latest.tick >= state.tick) continue
      const packet = publisher.snapshot(state)
      if (packet !== undefined) publisher.control(decoder.receive(packet).reply)
    }
    return stage(Array.from(sights.values(), ({ decoder }) => decoder))
  }
}

export const looking = (view: Listing, lead: number | undefined, projector?: Projector<unknown>): Look => ({
  name: asking(view), version: view.version,
  accepts: new Map(view.accepts?.map((message): readonly [string, FromPlayer] => [message.tag, message])),
  shows: new Set(view.nodes.map(({ key }) => key)),
  join: (connection, options) => receive(view, connection, { ...options, lead }),
  ...(projector && { here: () => mirror(projector) })
})
