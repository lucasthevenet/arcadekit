import { describe, member as runtime } from "../internal/keyed.js"
import { replay as replayFormat } from "../internal/formats.js"
import * as Effect from "effect/Effect"
import type { Definition } from "../Composition.js"
import * as Input from "../Input.js"
import * as Scene from "../Scene.js"
import * as Checkpoint from "../internal/checkpoint.js"
import {
  assemble, bubble, children, expand, inspect, node, walk, simulate, stageTree, type Submission, type Frame, type Nodes, type Participant
} from "../internal/nodes.js"
import { type Reaction } from "../internal/simulation.js"
import { decodeFact, evidence } from "./evidence.js"
import {
  Diverged, InvalidReplay, SimulationFailed, validateAnchor, type Boundary, type Recording, type Tick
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
export type Program = Scene.Any

function mismatch(tick: number, expected: Values.Json | undefined, actual: Values.Json | undefined, scene?: string) {
  const diff = Values.diff(expected, actual)
  if (diff) throw new Diverged({ tick, ...diff, ...(scene && { scene }) })
}

function anchorAt(tape: Recording, target: number, seek: boolean, options: Compatibility): Recording["initial"] {
  if (tape.format !== replayFormat || tape.random !== "lcg32/1" || tape.build !== options.build) {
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

function checkBoundary(boundary: Boundary, lastId: number, lastKey: number, tree: boolean) {
  if (boundary.lastKey < lastKey || boundary.lastId < lastId ||
      (!tree && (boundary.lastId !== 1 || boundary.lastKey !== 0)) ||
      (boundary.pending !== undefined && (boundary.pending === 0 || boundary.pending > boundary.lastKey)) ||
      (boundary.failed && !boundary.lastKey)) throw new TypeError("Invalid child boundary")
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
      const game: Game | undefined = "nodes" in JSON.parse(checkpoint)
        ? { initial: program, name: program.spec.name, version: program.spec.version ?? 1 }
        : undefined
      let roots: Nodes<Slot>
      let seed = 0
      let lastId = 0
      let lastKey = 0
      if (!game) {
        const state = yield* program.restore(checkpoint).pipe(Effect.mapError(invalid))
        roots = [node({ id: 0, scene: program, state })]
      } else {
        const saved = yield* Checkpoint.restore(game, checkpoint).pipe(Effect.mapError(invalid))
        seed = saved.seed
        lastId = saved.lastId
        lastKey = saved.lastKey
        roots = saved.nodes
      }

      let frames: { name: string; id: number; frame: Frame }[] = []
      let pending = anchor.pending
      while (tick < target) {
        const item = tape.ticks[tick - tape.initial.tick]!
        tick++
        if (item.tick !== tick || !!item.boundary !== !!game) throw new TypeError("Invalid replay timeline")
        const reactions = new Map<number, Reaction[]>()
        const requested: Array<NonNullable<Boundary["requested"]>[number]> = []
        const participants = walk(roots, true).filter(m => m.status === "active")
        const active = participants.filter(m => !m.slot.external)
        if (active.length !== item.frames.length) throw new TypeError("Wrong active scene count")
        frames = []
        const incoming = new Map(item.boundary?.incoming?.map(source => [source.id, source]))
        if (incoming.size !== (item.boundary?.incoming?.length ?? 0)) throw new TypeError("Duplicate hosted source")
        const batches = new Map<number, Submission>()
        for (const { slot } of participants) {
          if (slot.external) {
            const source = incoming.get(slot.id)
            if (source) {
              yield* slot.scene.restore(source.checkpoint).pipe(Effect.mapError(invalid))
              bubble(slot, { events: source.events.map(e => decodeFact(slot.scene, e)) }, reactions)
            }
            incoming.delete(slot.id)
            continue
          }
          const expected = item.frames[batches.size]!
          const { scene, id } = slot
          const { name } = scene.spec
          if (id !== expected.id || name !== expected.name) throw new TypeError("Wrong scene instance or order")
          const messages = yield* Effect.forEach(expected.receipts, r =>
            Effect.map(scene.decodeMessage(r.message), message => r.player ? { player: r.player, message } : message)).pipe(Effect.mapError(invalid))
          // Receipts already carry every command in dispatch order. Only replay the controls here.
          const input = expected.inputs.map(values => ({ input: Input.sample(scene.spec.input ?? Input.empty, values), commands: [] }))
          batches.set(slot.id, { messages, input, roster: expected.roster })
        }
        const root = roots[0]!.slot
        const first = batches.get(root.id)!
        let staged: Map<number, Frame>
        try {
          staged = game ? stageTree(root, batches, reactions)
            : new Map([[root.id, simulate(root, first.messages, first.input, undefined, undefined, first.roster)]])
        } catch (cause) {
          throw new SimulationFailed({ tick, scene: root.scene.spec.name, cause })
        }
        for (const { slot } of active) {
          const expected = item.frames[frames.length]!
          const { scene, id } = slot
          const { name } = scene.spec
          const frame = staged.get(id)!
          mismatch(tick, expected, evidence(slot, frame, tape.worlds), name)
          for (const command of frame.commands ?? []) {
            if (!("_tag" in command)) continue
            const target = slot.children?.find(m => m.slot.binding?.source === command.target)?.slot
            if (!target?.bound) throw new TypeError("Unbound child request")
            requested.push({ owner: slot.id, child: target.bound.name, instance: target.id, command: command._tag })
          }
          slot.state = frame.state
          frames.push(Object.freeze({ name, id, frame }))
        }

        if (incoming.size) throw new TypeError("Unrecognized hosted source")
        if (game && item.boundary) {
          const b = item.boundary
          const tree = Scene.hasChildren(game.initial)
          checkBoundary(b, lastId, lastKey, tree)
          mismatch(tick, b.requested ?? [], requested)
          if (b.tree !== undefined) {
            if (!tree) throw new TypeError("Unexpected tree edit")
            const next = yield* Checkpoint.restore(game, b.tree).pipe(Effect.mapError(invalid))
            if (next.tick !== tick || next.seed !== seed || next.lastId !== b.lastId || next.lastKey !== b.lastKey) {
              throw new TypeError("Inconsistent child boundary")
            }
            // Async preparation determines the commit tick. Every retained
            // instance must equal our re-simulation before accepting the edit.
            const prior = new Map(walk(roots).map(m => [m.slot.id, m.slot]))
            for (const { slot } of walk(next.nodes)) {
              const old = prior.get(slot.id)
              if (!old) {
                if (!slot.external && slot.state.tick !== 0) throw new TypeError("Non-initial child")
                continue
              }
              if (old.scene !== slot.scene || old.parentId !== slot.parentId ||
                  old.bound?.name !== slot.bound?.name || old.bound?.key !== slot.bound?.key) {
                throw new TypeError("Changed identity")
              }
              mismatch(tick, runtime(slot.scene).save(slot.state as never), runtime(old.scene).save(old.state as never))
            }
            roots = next.nodes
          } else {
            // Rebuild closures using the new parent model even when membership
            // did not change. A closure retained from an older tick is stale.
            for (const { slot } of walk(roots)) {
              if (!Scene.hasChildren(slot.scene) || slot.external) continue
              const bindings = children(slot.scene, slot.selection ?? slot.state)
              slot.selected = bindings.selected
              const active = slot.children ?? []
              if (bindings.size !== active.length) throw new TypeError("Missing child edit")
              for (const member of active) {
                const child = member.slot
                const binding = bindings.get(child.bound!.name)
                if (!binding || binding.scene !== child.scene || (binding.key ?? "") !== child.bound!.key ||
                    member.status !== (binding.status ?? "active")) {
                  throw new TypeError("Missing child replacement")
                }
                child.binding = binding
              }
            }
          }
          const committed = new Map<number, Frame["state"]>()
          for (const { slot } of walk(roots, true)) {
            assemble(slot)
            if (slot.selected) committed.set(slot.id, slot.state)
          }
          frames = frames.map(entry => {
            const state = committed.get(entry.id)
            return state ? Object.freeze({ ...entry, frame: Object.freeze({ ...entry.frame, state }) }) : entry
          })
          lastId = b.lastId
          lastKey = b.lastKey
          pending = b.pending
          checkpoint = Checkpoint.checkpoint(game, roots, { tick, seed, lastId, lastKey })
        } else {
          const { scene, state } = roots[0]!.slot
          checkpoint = scene.checkpoint(state as never)
        }
        checkState(item, checkpoint)
      }
      const common = { tick, checkpoint, hash: Snapshot.hash(checkpoint) }
      // The declaring scene owns the restored state and frame paired with its name and id.
      const state = roots[0]!.slot.state
      const position = Scene.hasChildren(program)
        ? Object.freeze({
          ...common, frames: Object.freeze(frames),
          state: describe(program, state, { ...inspect(game ? roots : expand(program, state).nodes), pending })
        })
        : Object.freeze({ ...common, state, frame: frames[0]?.frame })
      return position as unknown as Position<G>
    } catch (cause) {
      return yield* Effect.fail(cause instanceof Diverged || cause instanceof SimulationFailed ? cause : invalid(cause))
    }
  })
}
