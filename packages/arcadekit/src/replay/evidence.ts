import * as Schema from "effect/Schema"
import type * as Action from "../Action.js"
import type * as Scene from "../Scene.js"
import type { EncodedStack } from "../internal/checkpoint.js"
import type { Frame as LiveFrame, Participant } from "../internal/layers.js"
import { propCodec } from "../internal/simulation.js"
import type { Commit } from "../internal/trace.js"
import type { Boundary, Frame, Move, Recording } from "./format.js"
import * as Values from "./values.js"

const strict = { onExcessProperty: "error" } as const
const object = Schema.decodeUnknownSync(Schema.JsonObject)
const json = Schema.decodeUnknownSync(Schema.Json)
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
    name, id, input: frame.input, receipts, events: facts,
    ...(scheduled.length && { scheduled }),
    state: {
      tick, model, randomState, ...(randomSeed !== undefined && { randomSeed }),
      ...(streams && { streams }), ...(timers && { timers }),
      ...(world === undefined ? {} : { world: worlds === "full" ? world : Values.hash(world) })
    }
  }
}

export function route(move: Scene.Transition<Scene.Any>): Move {
  if (move._tag === "Pop") return { _tag: "Pop" }
  const { spec } = move.scene
  const name = spec.name
  if (!("props" in move)) return { _tag: move._tag, name }
  const props = "binding" in move && (move.binding as Scene.Mount).session ? null :
    json(Schema.encodeUnknownSync(propCodec(spec).schema, strict)(move.props))
  return move._tag === "Push" ? { _tag: move._tag, name, props, below: move.below } : { _tag: move._tag, name, props }
}

// For asynchronous entry, the original request and its successful installation may be many ticks apart.
// Capture the props and prepared data actually committed, never the loader or its service environment.
function installed(move: Scene.Transition<Scene.Any>, stack: EncodedStack): Move {
  if (!("props" in move)) return route(move)
  const state = JSON.parse(stack.layers.at(-1)!.members.at(-1)!.checkpoint)
  const data = {
    name: state.scene, props: state.props,
    ...(state.prepared === undefined ? {} : { prepared: state.prepared })
  }
  return move._tag === "Push" ? { _tag: move._tag, ...data, below: move.below } : { _tag: move._tag, ...data }
}

export function requested(frames: readonly { slot: { id: number }; frame: LiveFrame }[]) {
  return frames.flatMap(({ slot, frame }) => {
    const requests = []
    for (const move of frame.commands ?? []) {
      if (!("_tag" in move)) continue
      if (move._tag !== "CancelPending") requests.push({ owner: slot.id, move: route(move as Scene.Transition<Scene.Any>) })
      if (!move.target) break
    }
    return requests
  })
}

function eventSchema(scene: Scene.Any, tag: string) {
  return declaration([...(scene.spec.events ?? []), ...(scene.spec.actions ?? []).flatMap(a => a.events)], { _tag: tag })
}

export function decodeFact(scene: Scene.Any, fact: Schema.JsonObject) {
  return Schema.decodeUnknownSync(eventSchema(scene, String(fact._tag)), strict)(fact) as Message
}

export function boundary(commit: Commit, stack: EncodedStack): Boundary {
  const { lastId, lastKey } = stack
  const tree = stack.layers.some(l => l.owner !== undefined)
  const moves = requested(commit.frames)
  return {
    lastId, lastKey, pending: commit.pending !== undefined, failed: !!commit.failed,
    ...(commit.incoming?.length && { incoming: commit.incoming.map(({ slot, events }) => ({
      id: slot.id, checkpoint: slot.scene.checkpoint(slot.state as never),
      events: events.map(e => encode(eventSchema(slot.scene, e._tag), e))
    })) }),
    ...(moves.length && { requested: moves }),
    ...(commit.edited || (commit.applied && tree) ? { tree: JSON.stringify(stack) }
      : commit.applied && { applied: installed(commit.applied, stack) })
  }
}
