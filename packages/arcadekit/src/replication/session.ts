import type * as Player from "../Player.js"
import { Id as PlayerId } from "../Player.js"
import { compiledOf, type Game, type Shape } from "../internal/kernel/game.js"
import type { Placed } from "../internal/kernel/players.js"
import type { State } from "../internal/kernel/records.js"
import type { Showing, Shows } from "../server/showing.js"
import type { Commit, Contract, Plan, Projection, Publisher } from "./model.js"
import { project, type Source } from "./publisher.js"
import { streamOf } from "./wire.js"

/**
 * What a view selects out of one commit of a session, for one member of the match. The authority projects a commit and
 * sends that instead of the game itself.
 */
export type SessionProjection<G extends Shape, X, S, V, O> = Projection<Commit<G>, Player.Id, X, S, V, O>

/**
 * A view bound to the game whose commits it projects. A room of another game refuses it, so a projection can never be
 * pointed at one it was not written for. Give it to `Room.open` as `shows`.
 */
export interface Projector<out G, S = any, V = any, O = any, Id extends string = string> extends Shows<G> {
  /** What a machine is shown of it. */
  readonly view: Contract<S, V, O, Id>
  /** @internal The encoders of it, by player. */
  readonly bind: () => Plan<State, string>
}

/** What a page asks a room for to be shown this view, so that it cannot be taken for a game of the same name. */
export const asking = ({ name }: { readonly name: string }) => `view ${name}`

/** A commit and who is in it. A projection reads the first, and the encoder looks a recipient up in the second. */
interface Seen extends Commit {
  readonly players: readonly Placed[]
}

const commitOf = ({ tick, players, roster, model, game }: State): Seen =>
  ({ tick, model, players, roster: roster as readonly Player.Id[], read: what => game.read(what as never) as never })

/** What one machine is shown: a view for each of its players, or that of a spectator. */
function showing(plan: Plan<State, string>, match: string): Showing {
  const sights = new Map<string | null, { readonly publisher: Publisher<State>; shown: number }>()
  return {
    due(confirmed, players) {
      const eyes = players.length === 0 ? [null] : players
      for (const player of sights.keys()) if (!eyes.some(eye => eye === player)) sights.delete(player)
      return eyes.flatMap(player => {
        const sight = sights.get(player) ?? { publisher: plan.open(match, player), shown: 0 }
        sights.set(player, sight)
        if (sight.shown >= confirmed.tick) return []
        const packet = sight.publisher.snapshot(confirmed)
        if (packet === undefined) return []
        sight.shown = confirmed.tick
        return [packet]
      })
    },
    hear(packet) {
      const stream = streamOf(packet)
      if (stream === undefined) return false
      // One of a player who has left is about nothing any more.
      for (const { publisher } of sights.values()) if (publisher.stream === stream) publisher.control(packet)
      return true
    }
  }
}

/** Bind a view to a game, so a host of that game can project its commits. */
export function projector<G extends Shape, R, S, V, O, X, Id extends string>(
  game: Game<G, R>, contract: Contract<S, V, O, Id>, options: SessionProjection<G, X, S, V, O>
): Projector<Game<G, R>, S, V, O, Id> {
  const source: Source<Seen> = {
    rate: compiledOf(game).rate ?? 60,
    knows: player => player.length > 0,
    tick: commit => commit.tick,
    seated(commit, player) {
      // A member is its own identity here, so a slot can never hand one member's view to another.
      const found = commit.players.find(({ id }) => id === player)
      return found && { slot: found.slot, member: PlayerId.make(player) }
    }
  }
  const bind = (): Plan<State, string> => {
    const inner = project<Seen, Player.Id, S, V, O, X>(source, contract, options as never)
    let seen: { readonly state: State; readonly commit: Seen } | undefined
    const commitFor = (state: State) => {
      if (seen?.state !== state) seen = { state, commit: commitOf(state) }
      return seen.commit
    }
    return {
      open(match: string, player: string | null) {
        // A member is a `Player.Id` to a projection and a plain name to the host that routes its frames.
        const publisher = inner.open(match, player as Player.Id | null)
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
  const plan = bind()
  return Object.freeze({
    game, view: contract, name: asking(contract), version: contract.version, bind,
    begin: (match: string) => showing(plan, match)
  })
}
