import type * as Player from "../Player.js"
import { Id as PlayerId } from "../Player.js"
import { compiledOf, type Game, type Shape } from "../internal/kernel/game.js"
import type { Placed } from "../internal/kernel/players.js"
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
 * be pointed at one it was not written for.
 */
export interface Projector<out G, S = any, V = any, O = any, Id extends string = string> {
  readonly game: G
  /** What a machine is shown of it. */
  readonly view: Contract<S, V, O, Id>
  /** @internal The host that runs the game binds the projection to it. */
  readonly bind: (signature: string) => Plan<State, string>
}

/** A commit and who is in it. A projection reads the first, and the encoder looks a recipient up in the second. */
interface Seen extends Commit {
  readonly players: readonly Placed[]
}

const commitOf = ({ tick, players, roster, model, game }: State): Seen =>
  ({ tick, model, players, roster: roster as readonly Player.Id[], read: what => game.read(what as never) as never })

/** Bind a view to a game, so a host of that game can project its commits. */
export function projector<G extends Shape, R, S, V, O, X, Id extends string>(
  game: Game<G, R>, contract: Contract<S, V, O, Id>, options: SessionProjection<G, X, S, V, O>
): Projector<Game<G, R>, S, V, O, Id> {
  compiledOf(game)
  return Object.freeze({
    game,
    view: contract,
    bind(signature: string): Plan<State, string> {
      const source: Source<Seen> = {
        signature,
        knows: player => player.length > 0,
        tick: commit => commit.tick,
        seated(commit, player) {
          // A member is its own identity here, so a slot can never hand one member's view to another.
          const found = commit.players.find(({ id }) => id === player)
          return found && { slot: found.slot, member: PlayerId.make(player) }
        }
      }
      const inner = project<Seen, Player.Id, S, V, O, X>(source, contract, options as never)
      let seen: { readonly state: State; readonly commit: Seen } | undefined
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
            stream: publisher.stream,
            // A member the match has not enrolled yet hears nothing, because the game does not know it yet. Its first
            // snapshot is the first commit that holds it.
            snapshot: state =>
              player !== null && !state.roster.includes(player) ? undefined : publisher.snapshot(commitFor(state)),
            control: publisher.control
          }
        }
      }
    }
  })
}
