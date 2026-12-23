/**
 * A checkpoint: the flat node list of one commit, in tree order, plus the actions each player has blocked.
 *
 * Everything else is derived. Restoring starts at the root and asks each saved model for its `children`, which finds
 * the logic of every node again without a registry, and a tree that does not follow from its models is rejected.
 */
import * as Schema from "effect/Schema"
import { InvalidCheckpoint, MissingEngine } from "../errors.js"
import { checkpoint as checkpointFormat } from "../formats.js"
import type { Program } from "./program.js"
import { byText, type Node, type Record_, type State, type Timer } from "./records.js"
import type { Plan as WorldPlan } from "../world.js"
import { loadWorld, saveWorld } from "./world.js"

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
  format: Schema.Literal(checkpointFormat),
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

const codecFor = (scene: Record_, tag: string) => scene.codecs?.messages?.[tag]

/** Carry a node through its codecs. The kernel never looks at a model, a timer's body or a world. */
const through = (scene: Record_, own: Node, way: "encode" | "decode", world: (plan: WorldPlan, value: unknown) => unknown): Node => {
  const model = scene.codecs?.model
  const move = <A>(codec: Schema.ConstraintCodec<unknown, unknown> | undefined, value: A) =>
    codec === undefined ? value
      : way === "encode" ? Schema.encodeUnknownSync(codec, strict)(value) : Schema.decodeUnknownSync(codec, strict)(value)
  return {
    ...own,
    ...(scene.world !== undefined && own.world !== undefined && { world: world(scene.world, own.world) }),
    model: move(model, own.model),
    timers: own.timers.map((saved): Timer => {
      const codec = codecFor(scene, saved.tag)
      return codec === undefined || saved.body === undefined ? saved : { ...saved, body: move(codec, saved.body) }
    })
  }
}

/** What no tick could have left behind: a mount in the future, or timers that are due, out of order or unknown. */
function plausible(scene: Record_, own: Node, tick: number) {
  if (own.mounted > tick) throw new RangeError(`${own.path} mounts after tick ${tick}`)
  if ((scene.world === undefined) !== (own.world === undefined)) {
    throw new TypeError(`${own.path} was saved ${own.world === undefined ? "without" : "with"} an ECS world`)
  }
  own.timers.forEach(({ key, due, tag }, i) => {
    const last = own.timers[i - 1]
    if (due <= tick) throw new RangeError(`the timer ${key} of ${own.path} was due at tick ${due}`)
    if (last && byText(last.key, key) >= 0) throw new TypeError(`the timers of ${own.path} are out of order at ${key}`)
    if (!scene.update?.[tag]) throw new TypeError(`${own.path} does not handle ${tag}`)
  })
}

/**
 * Serialize one commit. The tree is not stored, because restoring derives it.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function save(program: Program, state: State): string {
  const saved = program.nodes(state, (scene, own) => through(scene, own, "encode", saveWorld)).map(live => live.node)
  return JSON.stringify({ format: checkpointFormat, scene: program.name, ...state, nodes: saved })
}

/**
 * Read a commit back and re-derive its tree. Throws `InvalidCheckpoint` for a tree that does not follow from the saved
 * models, and for a commit that breaks a schema or a rule of its scenes.
 *
 * @category Checkpoints
 * @since 1.0.0-alpha.3
 */
export function load(program: Program, checkpoint: string): State {
  try {
    const { format: _format, scene, ...read } = decodeEnvelope(JSON.parse(checkpoint))
    if (scene !== program.name) throw new TypeError(`expected ${program.name}, found ${scene}`)
    if (new Set(read.roster).size !== read.roster.length) throw new TypeError("a player is in the match twice")
    const state = read as State
    const nodes = program.nodes(state, (scene, own) => {
      plausible(scene, own, state.tick)
      return through(scene, own, "decode", (plan, data) => loadWorld(plan, data, program.services))
    }).map(live => live.node)
    const loaded: State = { ...state, nodes }
    program.judge(loaded)
    return loaded
  } catch (cause) {
    throw cause instanceof InvalidCheckpoint || cause instanceof MissingEngine ? cause : new InvalidCheckpoint({ cause })
  }
}
