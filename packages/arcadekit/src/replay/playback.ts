import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type { Definition } from "../Composition.js"
import * as Input from "../Input.js"
import * as Scene from "../Scene.js"
import * as Stack from "../internal/checkpoint.js"
import {
  bubble, decide, initialize, inspect, layer, walk, plan, simulate, type Frame, type Layers, type Participant
} from "../internal/layers.js"
import { propCodec, type Reaction } from "../internal/simulation.js"
import { decodeFact, evidence, requested, route } from "./evidence.js"
import {
  Diverged, InvalidReplay, SimulationFailed, validateAnchor, type Boundary, type Move, type Recording, type Tick
} from "./format.js"
import * as Snapshot from "./Snapshot.js"
import * as Values from "./values.js"
import type { Position } from "./Replay.js"

export interface Compatibility {
  readonly build?: string
}

export type Error = Diverged | InvalidReplay | SimulationFailed
type Slot = Participant<Scene.Any>
type Game = Definition<Scene.Any, Scene.Any>
export type Program = { readonly scene: Scene.Any } | { readonly definition: Game }
const strict = { onExcessProperty: "error" } as const

function mismatch(tick: number, expected: Values.Json | undefined, actual: Values.Json | undefined, scene?: string) {
  const diff = Values.diff(expected, actual)
  if (diff) throw new Diverged({ tick, ...diff, ...(scene && { scene }) })
}

function anchorAt(tape: Recording, target: number, seek: boolean, options: Compatibility): Recording["initial"] {
  if (tape.format !== 3 || tape.random !== "lcg32/1" || tape.build !== options.build) {
    throw new TypeError("Incompatible recording format, random algorithm or game build")
  }
  if (tape.endTick !== tape.initial.tick + tape.ticks.length || !Number.isSafeInteger(target) ||
      target < tape.initial.tick || target > tape.endTick) throw new RangeError("Tick outside recording")
  // Always execute the target tick to return its actual events, even if it has a checkpoint.
  if (seek) {
    for (let i = target - tape.initial.tick - 2; i >= 0; i--) {
      const item = tape.ticks[i]!
      if (item.checkpoint !== undefined) {
        if (item.tick !== tape.initial.tick + i + 1) throw new TypeError("Misplaced replay checkpoint")
        return { tick: item.tick, hash: item.hash, checkpoint: item.checkpoint }
      }
    }
  }
  return tape.initial
}

function moveFor(game: Game, move: Move): Scene.Transition<Scene.Any> {
  if (move._tag === "Pop") return { _tag: "Pop" }
  const scene = game.scenes.find(s => s.spec.name === move.name)
  if (!scene) throw new TypeError(`Unknown scene ${move.name}`)
  if (!("props" in move)) return { _tag: move._tag, scene }
  const props = Schema.decodeUnknownSync(propCodec(scene.spec).schema, strict)(move.props) as Scene.Props<Scene.Spec>
  return move._tag === "Push" ? { _tag: move._tag, below: move.below, scene, props } : { _tag: move._tag, scene, props }
}

// Replay the same pure stack edit at the recorded commit boundary. Loading never runs on this path.
function apply(
  game: Game, stack: Layers<Slot>, boundary: Boundary, tick: number, seed: number
): Layers<Slot> {
  const move = boundary.applied
  if (!move) return stack
  const next = plan<Scene.Any, Slot>(stack, moveFor(game, move))
  if (!("install" in next)) return next
  const { scene, props } = next
  const schema = scene.spec.prepared
  if (!!schema !== ("prepared" in move)) throw new TypeError("Missing or unexpected prepared data")
  const prepared = schema && "prepared" in move ? Schema.decodeUnknownSync(schema, strict)(move.prepared) : undefined
  try {
    return next.install(initialize(scene, props, boundary.lastId, { seed, prepared }))
  } catch (cause) {
    throw new SimulationFailed({ scene: scene.spec.name, tick, cause })
  }
}

function checkBoundary(boundary: Boundary, lastId: number, lastKey: number, tree: boolean) {
  const { pending, failed, applied } = boundary
  if (boundary.lastKey < lastKey || boundary.lastId < lastId || (!tree && boundary.lastId > boundary.lastKey + 1) ||
      ((pending || failed || applied) && !boundary.lastKey) ||
      (!tree && pending && (applied || failed)) || (applied && failed)) throw new TypeError("Invalid transition boundary")
}

function checkState(item: Tick, checkpoint: string) {
  const hash = Snapshot.hash(checkpoint)
  if (item.checkpoint !== undefined) {
    const difference = Snapshot.diff(item.checkpoint, checkpoint)
    if (difference) throw new Diverged({ tick: item.tick, ...difference })
  }
  mismatch(item.tick, { hash: item.hash }, { hash })
}

export function play<G extends Program>(
  program: G, tape: Recording, target: number, seek: boolean, options: Compatibility
): Effect.Effect<Position<G>, Error> {
  return Effect.gen(function*() {
    let tick = tape.initial.tick
    const invalid = (cause: unknown) => new InvalidReplay({ tick, cause })
    try {
      const anchor = anchorAt(tape, target, seek, options)
      tick = anchor.tick
      validateAnchor(anchor)
      let checkpoint = anchor.checkpoint
      const game = "definition" in program ? program.definition : undefined
      let stack: Layers<Slot>
      let seed = 0
      let lastId = 0
      let lastKey = 0
      if ("scene" in program) {
        const state = yield* program.scene.restore(checkpoint).pipe(Effect.mapError(invalid))
        stack = [layer({ id: 0, scene: program.scene, state })]
      } else {
        const saved = yield* Stack.restore(program.definition, checkpoint).pipe(Effect.mapError(invalid))
        seed = saved.seed
        lastId = saved.lastId
        lastKey = saved.lastKey
        stack = saved.layers
      }

      let frames: { name: string; id: number; frame: Frame }[] = []
      let pending = anchor.pending
      while (tick < target) {
        const item = tape.ticks[tick - tape.initial.tick]!
        tick++
        if (item.tick !== tick || !!item.boundary !== !!game) throw new TypeError("Invalid replay timeline")
        const reactions = new Map<number, Reaction[]>()
        const participants = walk(stack, true).filter(m => m.status === "active")
        const active = participants.filter(m => !m.slot.external)
        if (active.length !== item.frames.length) throw new TypeError("Wrong active scene count")
        frames = []
        let routed: Scene.Transition<Scene.Any> | undefined
        const incoming = new Map(item.boundary?.incoming?.map(source => [source.id, source.events]))
        for (const { slot } of participants) {
          if (slot.external) {
            const events = incoming.get(slot.id)
            if (events) bubble(slot, { events: events.map(e => decodeFact(slot.scene, e)) }, reactions)
            incoming.delete(slot.id)
            continue
          }
          const expected = item.frames[frames.length]!
          const { scene, id } = slot
          const { name } = scene.spec
          if (id !== expected.id || name !== expected.name) throw new TypeError("Wrong scene instance or order")
          const actions = yield* Effect.forEach(expected.receipts, r =>
            Effect.map(scene.decodeAction(r.action), action => r.player ? { player: r.player, action } : action)).pipe(Effect.mapError(invalid))
          const input = Input.sample(scene.spec.input ?? {}, expected.input)
          let frame: Frame
          try {
            frame = simulate(slot, actions, input, undefined, reactions.get(slot.id))
            bubble(slot, frame, reactions)
            if (game) for (const event of frame.events) routed ??= decide(game.routes, scene, event, frame)
          } catch (cause) {
            throw new SimulationFailed({ tick, scene: name, cause })
          }
          mismatch(tick, expected, evidence(slot, frame, tape.worlds), name)
          slot.state = frame.state
          frames.push(Object.freeze({ name, id, frame }))
        }

        if (incoming.size) throw new TypeError("Unrecognized hosted source")
        if (game && item.boundary) {
          const b = item.boundary
          mismatch(tick, { route: b.route ?? null }, { route: routed ? route(routed) : null })
          const tree = Scene.isTree(game.initial)
          checkBoundary(b, lastId, lastKey, tree)
          const moves = requested(frames.map(f => ({ slot: f, frame: f.frame })))
          mismatch(tick, b.requested ?? [], moves)
          if (b.tree !== undefined) {
            if (!tree || b.applied) throw new TypeError("Unexpected tree edit")
            const next = yield* Stack.restore(game, b.tree).pipe(Effect.mapError(invalid))
            if (next.tick !== tick || next.seed !== seed || next.lastId !== b.lastId || next.lastKey !== b.lastKey) {
              throw new TypeError("Inconsistent child boundary")
            }
            // Async preparation determines the commit tick. Every retained
            // instance must equal our re-simulation before accepting the edit.
            const prior = new Map(walk(stack).map(m => [m.slot.id, m.slot]))
            for (const { slot } of walk(next.layers)) {
              const old = prior.get(slot.id)
              if (!old) {
                if (!slot.external && slot.state.tick !== 0) throw new TypeError("Non-initial child")
                continue
              }
              if (old.scene !== slot.scene || old.parentId !== slot.parentId) throw new TypeError("Changed identity")
              mismatch(tick, slot.scene.checkpoint(slot.state as never), old.scene.checkpoint(old.state as never))
            }
            stack = next.layers
          } else stack = apply(game, stack, b, tick, seed)
          lastId = b.lastId
          lastKey = b.lastKey
          pending = b.pending ? lastKey : undefined
          checkpoint = Stack.checkpoint(game, stack, { tick, seed, lastId, lastKey })
        } else {
          const { scene, state } = stack[0]!.members[0]!.slot
          checkpoint = scene.checkpoint(state as never)
        }
        checkState(item, checkpoint)
      }
      const common = { tick, checkpoint, hash: Snapshot.hash(checkpoint) }
      // The declaring scene owns the restored state and frame paired with its name and id.
      const position = game
        ? Object.freeze({ ...common, state: Object.freeze({ tick, ...inspect(stack), pending }), frames: Object.freeze(frames) })
        : Object.freeze({ ...common, state: stack[0]!.members[0]!.slot.state, frame: frames[0]?.frame })
      return position as unknown as Position<G>
    } catch (cause) {
      return yield* Effect.fail(cause instanceof Diverged || cause instanceof SimulationFailed ? cause : invalid(cause))
    }
  })
}
