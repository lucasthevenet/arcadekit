/** How a page looks at a match through a view. In a room it is sent the views, and at home it makes the same ones itself. */
import type { State } from "../internal/kernel/records.js"
import type { Look, Sight } from "../internal/page/driver.js"
import type { FromPlayer } from "../Message.js"
import { type Any, asking } from "./contract.js"
import { receive } from "./peer.js"
import { type Presentation, presenting } from "./presentation.js"
import { receiver, type Receiver } from "./receiver.js"
import type { AnyScene } from "./scene.js"
import type { Eye, Projection } from "./serving.js"
import { standing } from "./standing.js"

/**
 * What a room would send of a match, for the machine that runs the match itself. Every view goes through the codecs of its
 * contract, so a page that works at home is shown the very same in a room.
 */
function mirror({ open, machine, view: contract }: Projection<Any, unknown, unknown>, show: ReturnType<typeof presenting>) {
  const match = "here", see = machine()
  let sights = new Map<string | null, { readonly eye: Eye; readonly decoder: Receiver<Any> }>()
  return (state: State, players: readonly string[]): Sight => {
    const eyes = players.length === 0 ? [null] : players
    sights = new Map(eyes.map(player => [player, sights.get(player) ?? {
      eye: open(match, player, see), decoder: receiver(contract, { player, match })
    }]))
    for (const { eye, decoder } of sights.values()) {
      if (decoder.latest !== undefined && decoder.latest.tick >= state.tick) continue
      const packet = eye.snapshot(state)
      if (packet !== undefined) eye.control(decoder.receive(packet).reply)
    }
    return show(Array.from(sights.values()).flatMap(({ decoder }) => decoder.latest ?? []))
  }
}

export const looking = (
  view: Any, { lead, present = [] }: { readonly lead?: number | undefined; readonly present?: readonly Presentation<any>[] | undefined },
  projection?: Projection<Any, unknown, unknown>
): Look => {
  const show = (list = present) => "nodes" in view ? standing(view as AnyScene, presenting(list)) : presenting(list)
  return {
  name: asking(view), version: view.version,
  accepts: new Map(view.accepts?.map((message): readonly [string, FromPlayer] => [message.tag, message])),
  join: (connection, options) => receive(view, connection, show(), { ...options, lead }),
  ...(projection && { here: () => mirror(projection, show()) })
  }
}
