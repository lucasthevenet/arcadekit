import type * as Player from "./Player.js"

/** Occupied slots in simulation order. Disconnected members stay assigned until released. */
export interface Roster {
  readonly members: readonly Player.Id[]
  readonly get: (member: Player.Id) => Player.Status | undefined
  readonly present: (member: Player.Id) => boolean
}

const cache = new WeakMap<readonly Player.Status[], Roster>()

/** Index an immutable simulation roster by member id. */
export function fromPlayers(players: readonly Player.Status[]): Roster {
  const previous = cache.get(players)
  if (previous) return previous
  const index = new Map<Player.Id, Player.Status>()
  for (const status of players) if (status.member !== null) index.set(status.member, status)
  const roster = Object.freeze({
    members: Object.freeze([...index.keys()]),
    get: (id: Player.Id) => index.get(id),
    present: (id: Player.Id) => index.get(id)?.present === true
  })
  if (Object.isFrozen(players)) cache.set(players, roster)
  return roster
}
