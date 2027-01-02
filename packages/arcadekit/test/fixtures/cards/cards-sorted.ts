/**
 * A hand is shown in order, whatever the order it was dealt in. That is a matter of the page alone: the rules, the contract
 * and the packets know nothing of it.
 */
import { Replica } from "arcadekit/replication"
import { TableView } from "./cards-contract.ts"

export const sorted = Replica.present(TableView, () => ({ owner }) =>
  owner ? { owner: { ...owner, cards: owner.cards.toSorted((a, b) => a - b) } } : {})
