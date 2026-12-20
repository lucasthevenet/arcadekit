import * as Schema from "effect/Schema"
import type * as Action from "../Action.js"
import type * as Scene from "../Scene.js"
import type { EncodedTree } from "../internal/checkpoint.js"
import type { Frame as LiveFrame, Participant } from "../internal/nodes.js"
import type { Commit } from "../internal/trace.js"
import type { Boundary, Frame, Recording } from "./format.js"
import * as Values from "./values.js"

const strict = { onExcessProperty: "error" } as const
const object = Schema.decodeUnknownSync(Schema.JsonObject)
type Message = { readonly _tag: string }
type Declaration = Schema.ConstraintCodec<unknown, unknown> & { readonly tag: string }

function declaration<T extends Declaration>(types: readonly T[], message: Message): T {
  const type = types.find(t => t.tag === message._tag)
  if (!type) throw new TypeError(`Unknown message ${message._tag}`)
  return type
}

function encode(type: Declaration, message: Message) {
  return object(Schema.encodeUnknownSync(type, strict)(message))
}

// Apply protocol codecs before retaining anything. A decoded class can contain values JSON would lose.
export function evidence(
  slot: Participant<Scene.Any>, frame: LiveFrame, worlds: Recording["worlds"], checkpoint?: string
): Frame {
  const { id, scene } = slot
  const { name, actions = [], events = [] } = scene.spec
  function receipt(value: unknown) {
    const r = value as Scene.Receipt<Action.Any>
    const type = declaration(actions, r.action)
    const action = encode(type, r.action)
    const origin = "player" in r ? { player: r.player as { slot: number } } : {}
    return r._tag === "Accepted"
      ? { _tag: r._tag, ...origin, action, events: r.events.map(e => encode(declaration(type.events, e), e)) }
      : { _tag: r._tag, ...origin, action, reason: encode(declaration(type.rejects, r.reason), r.reason) }
  }
  const receipts = frame.receipts.map(receipt)
  const scheduled = frame.scheduled.map(s => ({ key: s.key, receipt: receipt(s.receipt) }))
  const facts = frame.events.map(event => {
    const type = events.find(e => e.tag === event._tag) ?? declaration(actions.flatMap(a => a.events), event)
    return encode(type, event)
  })
  const { tick, model, randomState, world, randomSeed, streams, timers } =
    JSON.parse(checkpoint ?? scene.checkpoint(frame.state as never))
  return {
    name, id, ...(frame.roster && { roster: frame.roster }), input: frame.input, receipts, events: facts,
    ...(scheduled.length && { scheduled }),
    state: {
      tick, model, randomState, ...(randomSeed !== undefined && { randomSeed }),
      ...(streams && { streams }), ...(timers && { timers }),
      ...(world === undefined ? {} : { world: worlds === "full" ? world : Values.hash(world) })
    }
  }
}

function eventSchema(scene: Scene.Any, tag: string) {
  return declaration([...(scene.spec.events ?? []), ...(scene.spec.actions ?? []).flatMap(a => a.events)], { _tag: tag })
}

export function decodeFact(scene: Scene.Any, fact: Schema.JsonObject) {
  return Schema.decodeUnknownSync(eventSchema(scene, String(fact._tag)), strict)(fact) as Message
}

export function boundary(commit: Commit, tree: EncodedTree): Boundary {
  const { lastId, lastKey } = tree
  return {
    lastId, lastKey, failed: !!commit.failed,
    ...(commit.pending !== undefined && { pending: commit.pending }),
    ...(commit.incoming?.length && { incoming: commit.incoming.map(({ slot, events }) => ({
      id: slot.id, checkpoint: slot.scene.checkpoint(slot.state as never),
      events: events.map(e => encode(eventSchema(slot.scene, e._tag), e))
    })) }),
    ...(commit.requested?.length && { requested: commit.requested }),
    ...(commit.edited && { tree: JSON.stringify(tree) })
  }
}
