/**
 * Projecting a kernel session: the same view, read from a committed tree instead of an old scene's state.
 *
 * A session's authority commits a tree of nodes. A projection turns one commit into the view a single member may
 * know, and `SessionHost` sends that instead of the commit itself. The encoder, the codecs, the deltas, the interest
 * filters and the receiver are the ones `Replica` already had: only what a projection reads is new, which is why a
 * commit is addressed by contract here exactly as a scene addresses its neighbours with `$.get` and `$.all`.
 */
import type * as Player from "../Player.js"
import type * as Scene from "../Scene.js"
import { compiledOf, recordOf } from "../internal/kernel/contract.js"
import type { Program } from "../internal/kernel/program.js"
import type { Live, State } from "../internal/kernel/records.js"
import { Id as PlayerId } from "../internal/roster.js"
import type { Commit, Contract, Plan, Projection } from "./model.js"
import { project, type Source } from "./publisher.js"

/** What a view selects out of one commit of a kernel session, for one member of the match. */
export type SessionProjection<M, X, S, V, O> = Projection<Commit<M>, Player.Id, X, S, V, O>

/**
 * A view bound to the logic whose commits it projects. A host running another simulation refuses it, so a projection
 * can never be pointed at a tree it was not written for.
 */
export interface Projector<out L> {
  readonly logic: L
  /** @internal The host that runs the simulation binds the projection to it. */
  readonly bind: (program: Program, signature: string) => Plan<State, string>
}

/**
 * One commit, as a projection reads it. The tree is walked at most once per commit and shared by every connection
 * of that tick, so a match of many peers pays for one walk.
 */
export function commitOf(program: Program, state: State): Commit<unknown> {
  let walked: readonly Live[] | undefined
  const nodes = () => walked ??= program.nodes(state)
  const named = (name: string) => nodes().filter(live => live.scene.name === name)
  // The reads are addressed by contract, which carries the model and key types the public signature promises.
  return {
    tick: state.tick,
    roster: state.roster,
    get model() {
      return nodes()[0]?.node.model
    },
    get: (scene: { readonly name: string }, key?: unknown) => {
      return named(scene.name).find(live => key === undefined || live.node.key === key)?.node.model
    },
    all: (scene: { readonly name: string }) =>
      new Map(named(scene.name).map(live => [live.node.key, live.node.model]))
  } as unknown as Commit<unknown>
}

/** Bind a view to the logic of a simulation, so a host of that simulation can project its commits. */
export function projector<L extends Scene.AnyLogic, S, V, O, X>(
  logic: L, contract: Contract<S, V, O>, options: SessionProjection<unknown, X, S, V, O>
): Projector<L> {
  const compiled = compiledOf(logic.contract)
  if (recordOf(logic) === undefined || compiled?.tier !== "simulation") {
    throw new TypeError("A projection reads the logic of a Scene.simulation")
  }
  return Object.freeze({
    logic,
    bind(program: Program, signature: string): Plan<State, string> {
      const source: Source<Commit<unknown>> = {
        signature,
        // Which scenes accept a message is decided node by node, so there is no one list to hold the contract to.
        messages: contract.messages ?? [],
        knows: player => player.length > 0,
        tick: commit => commit.tick,
        seated(commit, player) {
          // A member is its own identity here, so a slot can never hand one member's view to another.
          const slot = (commit.roster as readonly string[]).indexOf(player)
          return slot < 0 ? undefined : { slot, member: PlayerId.make(player) }
        }
      }
      const inner = project<Commit<unknown>, Player.Id, S, V, O, X>(source, contract, options)
      let seen: { readonly state: State; readonly commit: Commit<unknown> } | undefined
      const commitFor = (state: State) => {
        if (seen?.state !== state) seen = { state, commit: commitOf(program, state) }
        return seen.commit
      }
      return {
        signature: inner.signature,
        open(match: string, player: string | null, accepted?: number, generation?: number) {
          // A member is a `Player.Id` to a projection and a plain name to the host that routes its frames.
          const publisher = inner.open(match, player as Player.Id | null, accepted, generation)
          return {
            // A member the match has not enrolled yet hears nothing: its own nodes are not in the tree, so there is
            // nothing true to tell it. The first snapshot is the first commit that holds it.
            snapshot: state =>
              player !== null && !state.roster.includes(player) ? undefined : publisher.snapshot(commitFor(state)),
            control: publisher.control
          }
        }
      }
    }
  })
}
