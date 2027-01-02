/**
 * A beast that the fog takes stays for a while where it was last seen. The page knew that much already, so the room is not
 * asked for anything more and does not know that this happens.
 */
import { Replica } from "arcadekit/replication"
import { MoorView } from "./fog-contract.ts"

export const lingering = (ticks: number) => Replica.present(MoorView, () => {
  let kept = new Map<string, { readonly row: MoorView["entities"][number]; readonly until: number }>()
  return ({ tick, entities }) => {
    const here = new Set(entities.map(({ id }) => id))
    const gone = [...kept].filter(([id, { until }]) => !here.has(id) && until > tick)
    kept = new Map([...gone, ...entities.map(row => [row.id, { row, until: tick + ticks }] as const)])
    return gone.length === 0 ? {} : { entities: [...entities, ...gone.map(([, { row }]) => row)] }
  }
})
