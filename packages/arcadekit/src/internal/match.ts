import { describe } from "./keyed.js"
import { sameScene } from "./settings.js"
import { instanceInputs, type Samples } from "./inputs.js"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import {
  Inactive, type Match, type MatchEvent,
  type MatchFrame, type Snapshot
} from "../Composition.js"
import { local } from "./dispatch.js"
import type { Ticket } from "../Message.js"
import type { Options } from "../Session.js"
import * as Scene from "../Scene.js"
import { restore, type Start } from "./checkpoint.js"
import { Closed, InputFull, PolicyBusy, type InvalidCheckpoint } from "./errors.js"
import { assemble, bubble, inspect, walk, stageTree, type Submission, type Frame, type Slot } from "./nodes.js"
import { observations } from "./observations.js"
import { capacity, runtime } from "./runtime.js"
import type { Reaction } from "./simulation.js"
import { sceneTree, type PrepareView } from "./tree.js"
import { trace, Trace, type ChildRequest } from "./trace.js"

interface Staged<S extends Scene.Any> {
  readonly slot: Slot<S>
  frame: Frame
}

export function openMatch<S extends Scene.Any, I extends S, E, R, P>(
  initial: I, source: { readonly props: Scene.Props<I["spec"]> } | { readonly checkpoint: string },
  options: Options, prepareView?: PrepareView<S, P, R>
): Effect.Effect<Match<S, E, P>, P | InvalidCheckpoint, R | Scope.Scope> {
  return Effect.gen(function*() {
    const definition = { initial, name: initial.spec.name, version: initial.spec.version ?? 1 }
    const start: Start<S, I> = "checkpoint" in source
      ? yield* restore<S, I>(definition, source.checkpoint)
      : { props: source.props, seed: options.seed ?? 0, players: options.players ?? 1 }
    const inputLimit = capacity(options.inputCapacity ?? 256)
    const eventLimit = capacity(options.eventCapacity ?? 256)
    const policyLimit = capacity(options.policyCapacity ?? 64)
    const owner = yield* Scope.fork(yield* Effect.scope)
    const tree = yield* sceneTree<S, I, R, P>(definition, start, inputLimit, owner, prepareView).pipe(
      Effect.onError(cause => Scope.close(owner, Exit.failCause(cause)))
    )
    let tick = "tick" in start ? start.tick : 0

    function snapshot(): Snapshot<S, P> {
      return describe(initial, tree.roots[0]!.slot.state, {
        ...inspect(tree.roots, tree.pendingFor),
        pending: tree.pending, lastTransition: tree.last
      })
    }

    for (const { slot } of walk(tree.roots)) yield* slot.commands?.commit(slot.state) ?? Effect.void
    let state = snapshot()
    const commits = trace(() => tree.checkpoint(tick), () => ({
      name: definition.name, tick, current: state.current, scenes: state.scenes,
      pending: tree.pending, checkpoint: tree.capture(tick)
    }), () => tree.pending)
    const observers = observations<Snapshot<S, P>, MatchEvent<S>>(() => state, eventLimit)
    const match = yield* runtime<E, R>(policyLimit, () => {
      observers.close()
      tree.close()
    }, Scope.close(owner, Exit.void))
    const lock = Semaphore.makeUnsafe(1)

    function send<T extends S, A extends Scene.Intent<T["spec"]>>(
      scene: T, message: A, options?: { readonly instance: number; readonly slot?: number }, playerOnly = false
    ) {
      type Outcome = Scene.Receipt<Extract<Scene.Messages<T["spec"]>, { readonly tag: A["_tag"] }>>
      return lock.withPermit(Effect.suspend<Ticket<Outcome>, Closed | Inactive | InputFull, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        const targets = walk(tree.roots).filter(m => sameScene(m.slot.scene, scene) && (!options || options.instance === m.slot.id))
        const target = targets[0]
        if (targets.length !== 1 || target?.status !== "active") {
          return Effect.fail(new Inactive({ scene: scene.spec.name }))
        }
        if (target.slot.link) {
          const remote = target.slot.link.handle.player
          return remote.send(message as never).pipe(
            Effect.map(ticket => ({
              awaitConfirmed: ticket.awaitConfirmed.pipe(Effect.mapError(() => new Closed()))
            } as Ticket<Outcome>)),
            Effect.mapError(error => error instanceof InputFull ? error : new Closed())
          )
        }
        if (target.slot.external) return Effect.fail(new Closed())
        const slot = options?.slot ?? 0
        if (!Number.isSafeInteger(slot) || slot < 0 || slot >= (target.slot.state as Scene.State<S["spec"]>).players.length) {
          return Effect.fail(new Inactive({ scene: scene.spec.name }))
        }
        return target.slot.input.enqueue(local<S["spec"]>(scene)(message, playerOnly, slot)) as Effect.Effect<Ticket<Outcome>, InputFull>
      }))
    }

    // Stage every scene first. A broken sibling or handler cannot publish a partial tick.
    function stage(inputs: Samples) {
      const frames: Staged<S>[] = []
      const jobs: Effect.Effect<void, E, R>[] = []
      const incoming: { slot: Slot<S>; events: Frame["events"] }[] = []
      let eventIndex = 0
      const reactions = new Map<number, Reaction[]>()
      const batches = new Map<number, Submission>()
      const active = walk(tree.roots, true)
      for (const { slot, status } of active) {
        if (status !== "active") continue
        if (slot.external) {
          if (slot.link?.facts.length) {
            const facts = { slot, events: slot.link.facts.slice() }
            bubble(slot, facts, reactions)
            incoming.push(facts)
          }
          continue
        }
        const name = slot.scene.spec.name
        const input = inputs[instanceInputs]?.get(slot.id) ?? (Object.hasOwn(inputs, name) ? inputs[name] : {})
        batches.set(slot.id, { input, messages: slot.input.messages })
      }
      const staged = stageTree(tree.roots[0]!.slot, batches, reactions, commits.probe)
      for (const { slot, status } of active) {
        if (status !== "active" || slot.external) continue
        const frame = staged.get(slot.id)!
        const entry = { slot, frame }
        frames.push(entry)
        for (const event of frame.events) {
          const index = eventIndex++
          for (const policy of slot.settings.policies) {
            if (sameScene(policy.scene, slot.scene) && policy.tag === event._tag) {
              const confirmation = Object.freeze({ instance: slot.id, tick: tick + 1, index })
              jobs.push(Effect.suspend(() => policy.run(entry.frame.state as never, event as never, confirmation) as Effect.Effect<void, E, R>))
            }
          }
        }
      }
      return { frames, jobs, incoming }
    }

    const step: Match<S, E, P>["step"] = (inputs = {}) => lock.withPermit(Effect.uninterruptible(Effect.gen(function*() {
      if (match.closed) return yield* Effect.fail(new Closed())
      if (match.busy) return yield* Effect.fail(new PolicyBusy())
      const live = walk(tree.roots)
      for (const { slot } of live) {
        const link = slot.link
        if (!link) continue
        const state = yield* Effect.result(link.handle.read(state => state))
        if (state._tag === "Success") slot.state = state.success
      }
      let staged: ReturnType<typeof stage>
      try {
        staged = stage(inputs)
      } catch (cause) {
        return yield* match.fail(tick + 1, cause)
      }
      const { frames, jobs, incoming } = staged
      const requested: ChildRequest[] = []
      const previousTransition = tree.last
      tree.begin()
      for (const { slot } of live) {
        if (!slot.link) continue
        const consumed = incoming.find(f => f.slot === slot)
        if (consumed) slot.link.facts.splice(0, consumed.events.length)
        if (!slot.link.ended) continue
        const parent = live.find(m => m.slot.id === slot.parentId)?.slot
        if (!parent || tree.loading(slot) ||
            frames.find(f => f.slot === parent)?.frame.commands?.some(c => "_tag" in c && c.target === slot.binding?.source)) continue
        slot.link.ended = false
        yield* tree.request(parent, slot)
      }
      for (const { slot, frame } of frames) {
        for (const command of frame.commands ?? []) {
          if (!("_tag" in command)) continue
          const target = slot.children?.find(m => m.slot.binding?.source === command.target)?.slot
          if (!target) return yield* match.fail(tick + 1, new TypeError("The command targets an unbound child"))
          if (commits.active) requested.push({
            owner: slot.id, child: target.bound!.name, instance: target.id, command: command._tag
          })
          if (command._tag === "CancelJoin") yield* tree.cancel(target.id)
          else yield* tree.request(slot, target, command._tag === "Join" ? command.session : undefined, frame.state)
        }
      }
      for (const { slot, frame } of frames) {
        if (!Scene.hasChildren(slot.scene)) continue
        const edit = yield* Effect.exit(tree.reconcile(slot, frame.state))
        if (Exit.isFailure(edit)) return yield* match.fail(tick + 1, edit.cause)
      }
      if (match.closed) {
        tree.close()
        return yield* Effect.fail(new Closed())
      }
      // No yields between committing the first scene and exposing the complete tick.
      tick++
      for (const { slot, frame } of frames) slot.state = frame.state
      const finish = tree.commit()
      for (const entry of frames) {
        if (!entry.slot.selected) continue
        assemble(entry.slot)
        entry.frame = Object.freeze({ ...entry.frame, state: entry.slot.state })
      }
      state = snapshot()
      if (commits.active) commits.publish({
        tick, frames, incoming, requested, edited: tree.edited, pending: tree.pending,
        failed: tree.last?._tag === "TransitionFailed" && tree.last !== previousTransition
      })
      observers.publish(state, () => {
        const events: MatchEvent<S>[] = []
        for (const { slot, frame } of frames) {
          for (const event of frame.events) {
            events.push(Object.freeze({
              tick, index: events.length, id: slot.id, name: slot.scene.spec.name, event
            }) as MatchEvent<S>)
          }
        }
        return events
      })
      if (jobs.length) match.offer(Effect.forEach(jobs, job => job, { discard: true }))
      for (const { slot, frame } of frames) slot.input.commit(frame.receipts)
      yield* finish
      for (const { slot, frame } of frames) {
        if (!slot.commands) continue
        const result = yield* Effect.exit(slot.commands.commit(frame.state, frame))
        if (Exit.isFailure(result)) return yield* match.fail(tick, result.cause)
      }
      for (const { slot } of walk(tree.roots)) {
        if (slot.state.tick === 0 && slot.commands) yield* slot.commands.commit(slot.state)
      }
      const committed = frames.map(({ slot, frame }) => Object.freeze({ id: slot.id, name: slot.scene.spec.name, frame }))
      return Object.freeze({ state, frames: Object.freeze(committed) }) as MatchFrame<S, P>
    })))

    return {
      step, send,
      player: (scene, options) => {
        const target = walk(tree.roots).find(m => sameScene(m.slot.scene, scene) && (!options || options.instance === m.slot.id))
        return { slot: target?.slot.link?.handle.player.slot ?? options?.slot ?? 0, send: message => send(scene, message, options, true) }
      },
      read: <A>(select: (s: Snapshot<S, P>) => A) =>
        Effect.suspend(() => match.closed ? Effect.fail(new Closed()) : Effect.succeed(select(state))),
      changes: observers.changes,
      events: observers.events,
      [Trace]: commits,
      checkpoint: Effect.sync(commits.checkpoint),
      stop: match.stop,
      awaitExit: match.awaitExit
    }
  })
}
