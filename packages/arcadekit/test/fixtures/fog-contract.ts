/** What a page is told on the moor, and how it walks there. Nothing in here says that there are more beasts than it sees. */
import { Schema } from "effect"
import { Input } from "arcadekit"
import { Replica } from "arcadekit/replication"

export const Walk = Input.actions("Walk", { X: Input.axis() })
export const WalkKeys = Input.bind(Walk, { X: [Input.keys("KeyA", "KeyD")] })

export class MoorView extends Replica.Contract("Moor", {
  version: 1, input: Walk, shared: Schema.Null, owner: Schema.Finite,
  entity: Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
}) {}
