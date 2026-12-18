import { instanceInputs, type Samples } from "./inputs.js"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Scope from "effect/Scope"
import * as Semaphore from "effect/Semaphore"
import {
  type Composition, Inactive, type Match, type MatchEvent,
  type MatchFrame, type Snapshot
} from "../Composition.js"
import { local } from "./dispatch.js"
import type { Ticket } from "../Action.js"
import type { Options } from "../Session.js"
import * as Scene from "../Scene.js"
import type { Start } from "./checkpoint.js"
import { Closed, InputFull, PolicyBusy } from "./errors.js"
import { bubble, inspect, walk, simulate, type Frame, type Slot } from "./layers.js"
import { observations } from "./observations.js"
import { capacity, runtime } from "./runtime.js"
import type { Reaction } from "./simulation.js"
import { transitions } from "./transitions.js"
import { trace, Trace } from "./trace.js"

interface Staged<S extends Scene.Any> {
  readonly slot: Slot<S>
  readonly frame: Frame
}

export function openMatch<S extends Scene.Any, I extends S, E, R, P>(
  game: Composition<S, I, E, R, P>, start: Start<S, I>, options: Options
): Effect.Effect<Match<S, E, P>, P, R | Scope.Scope> {
  return Effect.gen(function*() {
    const inputLimit = capacity(options.inputCapacity ?? 256)
    const eventLimit = capacity(options.eventCapacity ?? 256)
    const policyLimit = capacity(options.policyCapacity ?? 64)
    const owner = yield* Scope.fork(yield* Effect.scope)
    const tree = yield* transitions(game, start, inputLimit, owner).pipe(
      Effect.onError(cause => Scope.close(owner, Exit.failCause(cause)))
    )
    let tick = "tick" in start ? start.tick : 0

    function snapshot(): Snapshot<S, P> {
      return Object.freeze({
        tick, ...inspect(tree.stack, tree.pendingFor),
        pending: tree.pending, lastTransition: tree.last
      })
    }

    for (const { slot } of walk(tree.stack)) yield* slot.commands?.commit(slot.state) ?? Effect.void
    let state = snapshot()
    const commits = trace(() => tree.checkpoint(tick), () => ({
      name: game.definition.name, tick, current: state.current, scenes: state.scenes,
      pending: tree.pending, checkpoint: tree.capture(tick)
    }), () => tree.pending)
    const observers = observations<Snapshot<S, P>, MatchEvent<S>>(() => state, eventLimit)
    const match = yield* runtime<E, R>(policyLimit, () => {
      observers.close()
      tree.close()
    }, Scope.close(owner, Exit.void))
    const lock = Semaphore.makeUnsafe(1)

    const transition: Match<S, E, P>["transition"] = move => lock.withPermit(Effect.uninterruptible(Effect.gen(function*() {
      if (match.closed) return yield* Effect.fail(new Closed())
      const root = tree.stack[0]!.members[0]!.slot
      const ticket = yield* tree.request(move, root.children ? root : undefined)
      if (match.closed) {
        tree.close()
        return yield* Effect.fail(new Closed())
      }
      state = snapshot()
      observers.publish(state, () => [])
      return ticket
    })))

    const bindings = new Map(game.definition.scenes.map(scene => [scene, local<S["spec"]>(scene)]))
    function send<T extends S, A extends Scene.Intent<T["spec"]>>(
      scene: T, action: A, options?: { readonly instance: number }, playerOnly = false
    ) {
      type Outcome = Scene.Receipt<Extract<Scene.Actions<T["spec"]>, { readonly tag: A["_tag"] }>>
      return lock.withPermit(Effect.suspend<Ticket<Outcome>, Closed | Inactive | InputFull, never>(() => {
        if (match.closed) return Effect.fail(new Closed())
        const targets = walk(tree.stack).filter(m => m.slot.scene === scene && (!options || options.instance === m.slot.id))
        const target = targets[0]
        if (targets.length !== 1 || target?.status !== "active") {
          return Effect.fail(new Inactive({ scene: scene.spec.name }))
        }
        if (target.slot.link) {
          const remote = target.slot.link.handle.player
          return remote.send(action as never).pipe(
            Effect.map(ticket => ({
              awaitConfirmed: ticket.awaitConfirmed.pipe(Effect.mapError(() => new Closed()))
            } as Ticket<Outcome>)),
            Effect.mapError(error => error instanceof InputFull ? error : new Closed())
          )
        }
        if (target.slot.external) return Effect.fail(new Closed())
        return target.slot.input.enqueue((bindings.get(scene) ?? local<S["spec"]>(scene))(action, playerOnly)) as Effect.Effect<Ticket<Outcome>, InputFull>
      }))
    }

    // Stage every scene first. A broken sibling or handler cannot publish a partial tick.
    function stage(inputs: Samples) {
      const frames: Staged<S>[] = []
      const jobs: Effect.Effect<void, E, R>[] = []
      const incoming: { slot: Slot<S>; events: Frame["events"] }[] = []
      let eventIndex = 0
      const reactions = new Map<number, Reaction[]>()
      for (const { slot, status } of walk(tree.stack, true)) {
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
        const frame = simulate(slot, slot.input.actions, input, commits.probe, reactions.get(slot.id))
        bubble(slot, frame, reactions)
        frames.push({ slot, frame })
        for (const event of frame.events) {
          const index = eventIndex++
          for (const policy of game.policies) {
            if (policy.scene === slot.scene && policy.tag === event._tag) {
              const confirmation = Object.freeze({ instance: slot.id, tick: tick + 1, index })
              jobs.push(Effect.suspend(() => policy.run(frame.state as never, event as never, confirmation)))
            }
          }
        }
      }
      return { frames, jobs, incoming }
    }

    const step: Match<S, E, P>["step"] = (inputs = {}) => lock.withPermit(Effect.uninterruptible(Effect.gen(function*() {
      if (match.closed) return yield* Effect.fail(new Closed())
      if (match.busy) return yield* Effect.fail(new PolicyBusy())
      const live = walk(tree.stack)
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
      tree.begin()
      for (const { slot } of live) {
        if (!slot.link) continue
        const consumed = incoming.find(f => f.slot === slot)
        if (consumed) slot.link.facts.splice(0, consumed.events.length)
        if (!slot.link.ended) continue
        const parent = live.find(m => m.slot.id === slot.parentId)?.slot
        if (!parent || tree.loading(slot.bound ? slot : parent) ||
            frames.find(f => f.slot === parent)?.frame.commands?.some(c => "_tag" in c && (!slot.bound || c.target === slot.source))) continue
        slot.link.ended = false
        const recovery = slot.binding?.onExit?.()
        if (!recovery || recovery._tag === "CancelPending") return yield* match.fail(tick + 1, new Closed())
        yield* tree.request(recovery as Scene.Transition<S>, parent, slot.bound ? slot : undefined)
      }
      for (const { slot, frame } of frames) {
        for (const command of frame.commands ?? []) {
          if (!("_tag" in command)) continue
          const target = command.target && slot.children?.[0]?.members.find(m => m.slot.source === command.target)?.slot
          if (command.target && !target) return yield* match.fail(tick + 1, new TypeError("The command targets an unbound child"))
          if (command._tag === "CancelPending") yield* tree.cancel(target?.id ?? slot)
          else yield* tree.request(command as Scene.Transition<S>, slot, target)
          if (!target) break
        }
      }
      for (const { slot, frame } of frames) {
        if (!Scene.isTree(slot.scene) || !slot.scene.bindings) continue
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
      const previousTransition = tree.last
      const finish = tree.commit()
      state = snapshot()
      if (commits.active) commits.publish({
        tick, frames, incoming, applied: tree.applied, edited: tree.edited, pending: tree.pending,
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
      for (const { slot } of walk(tree.stack)) {
        if (slot.state.tick === 0 && slot.commands) yield* slot.commands.commit(slot.state)
      }
      const committed = frames.map(({ slot, frame }) => Object.freeze({ id: slot.id, name: slot.scene.spec.name, frame }))
      return Object.freeze({ state, frames: Object.freeze(committed) }) as MatchFrame<S, P>
    })))

    return {
      transition, step, send,
      player: (scene, options) => {
        const target = walk(tree.stack).find(m => m.slot.scene === scene && (!options || options.instance === m.slot.id))
        return { slot: target?.slot.link?.handle.player.slot ?? 0, send: action => send(scene, action, options, true) }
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
