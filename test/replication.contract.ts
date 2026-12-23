import { Schema } from "effect"
import { Input, Message, Scene, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import type { SessionHost } from "arcadekit/server"

class Reset extends Message.make("Reset") {}
const Pad = Input.actions("Track", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]), Dash: Input.button(), Aim: Input.choice({ at: Schema.Finite })
})
const Track = Scene.simulation({
  name: "Track", input: Pad, model: Schema.Struct({ mint: Schema.Finite, ready: Schema.Int })
})
const TrackLogic = Track.logic({ init: () => ({ mint: 0, ready: 0 }), on: { Dash: $ => $ } })

const contract = Replica.define({
  name: "race", version: 1, input: Pad, entity: Schema.Finite, shared: Schema.Int, owner: Schema.String
})
const plan = contract.project(TrackLogic, {
  shared: commit => commit.tick, owner: (commit, { member }) => `${member} ${commit.model.ready}`,
  entities: () => ["mint" as const], id: id => id, interest: () => () => true, entity: (id, commit) => commit.model[id]
})
export const options: SessionHost.Options = { match: "test", signature: "1", replication: plan }
declare const view: typeof contract.scene
Session.replica(view, { room: { room: "mint" } as never })
// @ts-expect-error A private schema requires a private projection
contract.project(TrackLogic, { shared: () => 0, entities: () => [], id: () => "", interest: () => () => true, entity: () => 0 })
contract.project(TrackLogic, {
  owner: () => "ok", shared: () => 0, entities: () => ["mint" as const], id: id => id, interest: () => () => true,
  // @ts-expect-error The entity projection must match the declared wire type
  entity: id => id
})
// @ts-expect-error What a peer tells the authority is input, so a replica names no messages
Replica.define({ name: "bad", version: 1, accepts: [Reset], shared: Schema.Int })
