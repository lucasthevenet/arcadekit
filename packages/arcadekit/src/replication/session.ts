import type * as Player from "../Player.js"
import { Id as PlayerId } from "../Player.js"
import { compiledOf, type Game, type Shape } from "../internal/kernel/game.js"
import type { Program } from "../internal/kernel/program.js"
import type { State } from "../internal/kernel/records.js"
import type { Commit, Contract, Plan, Projection } from "./model.js"
import { project, type Source } from "./publisher.js"

/**
 * What a view selects out of one commit of a session, for one member of the match. The authority projects a commit and
 * `SessionHost` sends that instead of the game itself.
 */
export type SessionProjection<G extends Shape, X, S, V, O> = Projection<Commit<G>, Player.Id, X, S, V, O>

/**
 * A view bound to the game whose commits it projects. A host running another game refuses it, so a projection can never
 * be pointed at a tree it was not written for.
 */
export interface Projector<out G> {
  readonly game: G
  /** @internal The host that runs the game binds the projection to it. */
  readonly bind: (program: Program, signature: string) => Plan<State, string>
}

const commitOf = ({ tick, roster, model, game }: State): Commit =>
  ({ tick, model, roster: roster as readonly Player.Id[], read: what => game.read(what as never) as never })

/** Bind a view to a game, so a host of that game can project its commits. */
export function projector<G extends Shape, R, S, V, O, X>(
  game: Game<G, R>, contract: Contract<S, V, O>, options: SessionProjection<G, X, S, V, O>
): Projector<Game<G, R>> {
  compiledOf(game)
  return Object.freeze({
    game,
    bind(_program: Program, signature: string): Plan<State, string> {
      const source: Source<Commit> = {
        signature,
        knows: player => player.length > 0,
        tick: commit => commit.tick,
        seated(commit, player) {
          // A member is its own identity here, so a slot can never hand one member's view to another.
          const slot = (commit.roster as readonly string[]).indexOf(player)
          return slot < 0 ? undefined : { slot, member: PlayerId.make(player) }
        }
      }
      const inner = project<Commit, Player.Id, S, V, O, X>(source, contract, options as never)
      let seen: { readonly state: State; readonly commit: Commit } | undefined
      const commitFor = (state: State) => {
        if (seen?.state !== state) seen = { state, commit: commitOf(state) }
        return seen.commit
      }
      return {
        signature: inner.signature,
        open(match: string, player: string | null, accepted?: number, generation?: number) {
          // A member is a `Player.Id` to a projection and a plain name to the host that routes its frames.
          const publisher = inner.open(match, player as Player.Id | null, accepted, generation)
          return {
            // A member the match has not enrolled yet hears nothing, because the game does not know it yet. The first snapshot is the first commit that holds it.
            snapshot: state =>
              player !== null && !state.roster.includes(player) ? undefined : publisher.snapshot(commitFor(state)),
            control: publisher.control
          }
        }
      }
    }
  })
}
