/**
 * A checkpoint: the flat node list of one commit, in tree order, plus the actions each player has blocked.
 *
 * Everything else is derived. Restoring starts at the root and asks each saved model for its `children`, which finds
 * the logic of every node again without a registry, and a tree that does not follow from its models is rejected.
 */
import * as Schema from "effect/Schema"
import { InvalidCheckpoint, MissingEngine } from "../errors.js"
import { checkpoint as checkpointFormat } from "../formats.js"
import { jsonOf } from "../json.js"
import { type Program, selected } from "./program.js"
import { byText, inOrder, type Model, type Node, type Record_, type Spawned, type State, type Timer } from "./records.js"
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
  world: Schema.optionalKey(Schema.Json),
  /** The entity of a scene that lives in the world of one above it. */
  entity: Schema.optionalKey(Schema.Struct({ index: counter, generation: counter })),
  /** What was spawned into the collections of the scene. Restoring finds the logic of each in its `children`. */
  spawned: Schema.optionalKey(Schema.Struct({
    next: counter,
    open: Schema.Array(text),
    live: Schema.Array(Schema.Struct({ slot: text, key: counter, props: Schema.Json }))
  }))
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
const through = (
  scene: Record_, own: Node, way: "encode" | "decode", world: (plan: WorldPlan, value: unknown) => unknown,
  props: Model, roster: readonly string[]
): Node => {
  const move = (codec: Schema.ConstraintCodec<unknown, unknown> | undefined, value: unknown) =>
    codec === undefined ? value : jsonOf(codec)[way](value)
  const model = move(scene.codecs?.model, own.model)
  const collections = () => {
    const at = { ...own, model: way === "decode" ? model : own.model }
    return selected({ scene, node: at, props }, roster).filter(child => child.many)
  }
  if (way === "decode" && collections().map(({ name }) => name).join() !== (own.spawned?.open ?? []).join()) {
    throw new TypeError(`${own.path} was saved with other collections than its model selects`)
  }
  /** The logic of a member is in the entry it was spawned into, which the scene selects from its own model. */
  const member = (spawned: Spawned): Spawned => {
    const entry = collections().find(child => child.name === spawned.slot)
    if (!entry) throw new TypeError(`${own.path} holds no ${spawned.slot} with Scene.many`)
    return { ...spawned, props: move(entry.scene.codecs?.props, spawned.props) as Model }
  }
  return inOrder({
    ...own,
    ...(own.spawned && { spawned: { ...own.spawned, live: own.spawned.live.map(member) } }),
    ...(scene.world !== undefined && own.world !== undefined && { world: world(scene.world, own.world) }),
    model,
    timers: own.timers.map((saved): Timer => {
      const codec = codecFor(scene, saved.tag)
      return codec === undefined || saved.body === undefined ? saved : { ...saved, body: move(codec, saved.body) }
    })
  })
}

/** What no tick could have left behind: a mount in the future, or timers that are due, out of order or unknown. */
function plausible(scene: Record_, own: Node, tick: number) {
  if (own.mounted > tick) throw new RangeError(`${own.path} mounts after tick ${tick}`)
  if ((scene.world === undefined) !== (own.world === undefined)) {
    throw new TypeError(`${own.path} was saved ${own.world === undefined ? "without" : "with"} an ECS world`)
  }
  if ((scene.within === undefined) !== (own.entity === undefined)) {
    throw new TypeError(`${own.path} was saved ${own.entity === undefined ? "without" : "with"} an entity`)
  }
  own.spawned?.live.forEach(({ key }, i, live) => {
    if (key < 1 || key >= own.spawned!.next || i > 0 && key <= live[i - 1]!.key) {
      throw new RangeError(`${own.path} spawned ${key} out of order`)
    }
  })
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
  const saved = program.nodes(state, (scene, own, props) =>
    through(scene, own, "encode", saveWorld, props, state.roster)).map(live => live.node)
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
    const nodes = program.nodes(state, (scene, own, props) => {
      plausible(scene, own, state.tick)
      return through(scene, own, "decode", (plan, data) => loadWorld(plan, data, program.services), props, state.roster)
    }).map(live => live.node)
    const loaded: State = { ...state, nodes }
    program.judge(loaded)
    return loaded
  } catch (cause) {
    throw cause instanceof InvalidCheckpoint || cause instanceof MissingEngine ? cause : new InvalidCheckpoint({ cause })
  }
}
