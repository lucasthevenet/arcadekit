import * as Schema from "effect/Schema"
import type * as Message from "../Message.js"
import type * as Scene from "../Scene.js"
import type { EncodedTree } from "../internal/checkpoint.js"
import type { Frame as LiveFrame, Participant } from "../internal/nodes.js"
import type { Commit } from "../internal/trace.js"
import type { Boundary, Frame, Recording } from "./format.js"
import * as Values from "./values.js"

const strict = { onExcessProperty: "error" } as const
const object = Schema.decodeUnknownSync(Schema.JsonObject)
type Tagged = { readonly _tag: string }
type Declaration = Schema.ConstraintCodec<unknown, unknown> & { readonly tag: string }

function declaration<T extends Declaration>(types: readonly T[], message: Tagged): T {
  const type = types.find(t => t.tag === message._tag)
  if (!type) throw new TypeError(`Unknown message ${message._tag}`)
  return type
}

function encode(type: Declaration, message: Tagged) {
  return object(Schema.encodeUnknownSync(type, strict)(message))
}

// Apply protocol codecs before retaining anything. A decoded class can contain values JSON would lose.
export function evidence(
  slot: Participant<Scene.Any>, frame: LiveFrame, worlds: Recording["worlds"], checkpoint?: string
): Frame {
  const { id, scene } = slot
  const { name, messages = [], events = [] } = scene.spec
  function receipt(value: unknown) {
    const r = value as Scene.Receipt<Message.Any>
    const type = declaration(messages, r.message)
    const message = encode(type, r.message)
    const origin = "player" in r ? { player: r.player as { slot: number } } : {}
    return { ...origin, message }
  }
  const receipts = frame.receipts.map(receipt)
  const scheduled = frame.scheduled.map(s => ({ key: s.key, receipt: receipt(s.receipt) }))
  const facts = frame.events.map(event => {
    const type = declaration(events, event)
    return encode(type, event)
  })
  const playerEvents = frame.playerEvents?.map(list => list.map(event =>
    encode(declaration(scene.spec.players!.spec.events ?? [], event), event)
  ))
  const { tick, model, randomState, world, randomSeed, streams, timers, playerState } =
    JSON.parse(checkpoint ?? scene.checkpoint(frame.state as never))
  return {
    name, id, ...(frame.roster && { roster: frame.roster }),
    inputs: [frame.input, ...frame.players.slice(1).map(p => p.input)], receipts, events: facts,
    ...(playerEvents && { playerEvents }),
    ...(frame.playerEmissions && { playerEmissions: frame.playerEmissions }),
    ...(frame.emissions && { emissions: frame.emissions }),
    ...(scheduled.length && { scheduled }),
    state: {
      ...(playerState && { playerState }),
      tick, model, randomState, ...(randomSeed !== undefined && { randomSeed }),
      ...(streams && { streams }), ...(timers && { timers }),
      ...(world === undefined ? {} : { world: worlds === "full" ? world : Values.hash(world) })
    }
  }
}

function eventSchema(scene: Scene.Any, tag: string) {
  return declaration(scene.spec.events ?? [], { _tag: tag })
}

export function decodeFact(scene: Scene.Any, fact: Schema.JsonObject) {
  return Schema.decodeUnknownSync(eventSchema(scene, String(fact._tag)), strict)(fact) as Tagged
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
