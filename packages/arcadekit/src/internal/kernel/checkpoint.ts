/**
 * Checkpoint format 5: the flat node list of one commit, in tree order, plus the actions each player has blocked.
 *
 * Everything else is derived. Restoring starts at the root and asks each saved model for its `children`, which finds
 * the logic of every node again without a registry, and a tree that does not follow from its models is rejected.
 */
import * as Schema from "effect/Schema"
import { sceneCheckpoint } from "../formats.js"
import type { Program } from "./program.js"
import type { Node, Record_, State, Timer } from "./records.js"
import { moveWorld } from "./world.js"

const counter = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER - 1 }))
const text = Schema.String.check(Schema.isNonEmpty())

const timer = Schema.Struct({
  key: text,
  due: counter,
  tag: text,
  body: Schema.optionalKey(Schema.Json)
})

const node = Schema.Struct({
  path: text,
  key: Schema.NullOr(Schema.String),
  mounted: counter,
  opener: Schema.NullOr(Schema.String),
  model: Schema.Json,
  timers: Schema.Array(timer),
  random: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  /** The scene's ECS world, through its own plan's codec. Only a scene that declares a world has one. */
  world: Schema.optionalKey(Schema.Json)
})

const envelope = Schema.Struct({
  format: Schema.Literal(sceneCheckpoint),
  scene: text,
  tick: counter,
  seed: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })),
  roster: Schema.Array(Schema.String),
  /** Per player, held buttons whose press went to a captor through another action. */
  spent: Schema.Record(Schema.String, Schema.Array(text)),
  nodes: Schema.NonEmptyArray(node)
})

const strict = { onExcessProperty: "error" } as const
const decodeEnvelope = Schema.decodeUnknownSync(envelope, strict)

const invalid = (why: string) => new Error(`InvalidCheckpoint: ${why}`)

const codecFor = (scene: Record_, tag: string) => scene.codecs?.messages?.[tag]

/** Carry a model and its timers through a codec. The kernel never looks at either. */
const through = (scene: Record_, own: Node, way: "encode" | "decode"): Node => {
  const model = scene.codecs?.model
  const move = <A>(codec: Schema.ConstraintCodec<unknown, unknown> | undefined, value: A) =>
    codec === undefined ? value
      : way === "encode" ? Schema.encodeUnknownSync(codec, strict)(value) : Schema.decodeUnknownSync(codec, strict)(value)
  return {
    ...own,
    ...(scene.world !== undefined && own.world !== undefined && { world: moveWorld(scene.world, own.world, way) }),
    model: move(model, own.model),
    timers: own.timers.map((saved): Timer => {
      const codec = codecFor(scene, saved.tag)
      return codec === undefined || saved.body === undefined ? saved : { ...saved, body: move(codec, saved.body) }
    })
  }
}

/**
 * Serialize one commit. The tree is not stored, because restoring derives it.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function save(program: Program, state: State): string {
  const saved = program.nodes(state, (scene, own) => through(scene, own, "encode")).map(live => live.node)
  return JSON.stringify({ format: sceneCheckpoint, scene: program.name, ...state, nodes: saved })
}

/**
 * Read a commit back and re-derive its tree. A tree that does not follow from the saved models is rejected.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function load(program: Program, checkpoint: string): State {
  let read: typeof envelope.Type
  try {
    read = decodeEnvelope(JSON.parse(checkpoint))
  } catch (cause) {
    throw invalid(cause instanceof Error ? cause.message : "unreadable")
  }
  if (read.scene !== program.name) throw invalid(`expected ${program.name}, found ${read.scene}`)
  const { format: _format, scene: _scene, ...state } = read
  const nodes = program.nodes(state as State, (scene, own) => through(scene, own, "decode")).map(live => live.node)
  const loaded: State = { ...(state as State), nodes }
  program.judge(loaded)
  return loaded
}
