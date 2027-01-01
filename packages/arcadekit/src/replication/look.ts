/** How a page looks at a match through a view. In a room it is sent the views, and at home it makes the same ones itself. */
import type { FromPlayer } from "../Message.js"
import type { State } from "../internal/kernel/records.js"
import type { Look, Sight } from "../internal/page/driver.js"
import type { Contract, Publisher, View } from "./model.js"
import { receive, sightOf } from "./peer.js"
import { receiver, type Receiver } from "./receiver.js"
import { asking, type Projector } from "./session.js"

/**
 * What a room would send of a match, for the machine that runs the match itself. Every view goes through the codecs of its
 * contract, so a page that works at home is shown the very same in a room.
 */
function mirror({ bind, view: contract }: Projector<unknown>) {
  const plan = bind(), match = "here"
  let sights = new Map<string | null, { readonly publisher: Publisher<State>; readonly decoder: Receiver<unknown, unknown, unknown> }>()
  let sight: Sight = sightOf([])
  return (state: State, players: readonly string[]): Sight => {
    const eyes = players.length === 0 ? [null] : players
    sights = new Map(eyes.map(player => [player, sights.get(player) ?? {
      publisher: plan.open(match, player), decoder: receiver(contract, { player, match })
    }]))
    for (const { publisher, decoder } of sights.values()) {
      if (decoder.latest !== undefined && decoder.latest.tick >= state.tick) continue
      const packet = publisher.snapshot(state)
      if (packet !== undefined) publisher.control(decoder.receive(packet).reply)
    }
    const before = sight.model as readonly View<unknown, unknown, unknown>[]
    const views = Array.from(sights.values()).flatMap(({ decoder }) => decoder.latest ?? [])
    if (views.length !== before.length || views.some((view, i) => view !== before[i])) sight = sightOf(views)
    return sight
  }
}

export const looking = (view: Contract<any, any, any>, lead: number | undefined, projector?: Projector<unknown>): Look => ({
  name: asking(view), version: view.version,
  accepts: new Map(view.accepts?.map((message): readonly [string, FromPlayer] => [message.tag, message])),
  join: (connection, options) => receive(view, connection, { ...options, lead }),
  ...(projector && { here: () => mirror(projector) })
})
