/** Drive a game by hand, and check that however a machine got to a commit it goes on with the same bytes. */
import { Context, type Effect } from "effect"
import { expect } from "vitest"
import { Input, Node, Player } from "arcadekit"
import { load, save } from "../packages/arcadekit/src/internal/kernel/checkpoint.js"
import type { Game as AnyGame } from "../packages/arcadekit/src/internal/kernel/game.js"
import { type Program, program } from "../packages/arcadekit/src/internal/kernel/program.js"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"
import type { Input as Frames, State } from "../packages/arcadekit/src/internal/kernel/records.js"

const player = Player.Id.make("0")
const here = present([player])
/** As long as this many ticks. */
export const ticks = (count: number) => `${count * 50 / 3} millis` as const
/** A tick in which the one player does this, or nothing. */
export const does = (...what: readonly Input.Pressable[]): Frames =>
  ({ players: here, frames: { [player]: what.reduce<Input.Frame>((frame, one) => Input.raise(frame, one), Input.neutral) } })
/** A tick with these players, by id, and what each of them does. */
export const they = (doing: Readonly<Record<string, readonly Input.Pressable[]>>): Frames => ({
  players: present(Object.keys(doing).map(id => Player.Id.make(id))),
  frames: Object.fromEntries(Object.entries(doing).map(([id, what]) =>
    [id, what.reduce<Input.Frame>((frame, one) => Input.raise(frame, one), Input.neutral)]))
})
export const quiet = (count: number): readonly Frames[] => Array.from({ length: count }, () => does())

const open = (game: AnyGame<any>) => program(game, { services: Context.empty() })
const run = (game: Program, from: State, inputs: readonly Frames[]) => inputs.reduce<State>((state, input) => game.tick(state, input), from)

/** What the root of a game offers after each of these ticks. */
export function through<Root, A>(
  game: AnyGame<any>, _root: { readonly Service: Root }, inputs: readonly Frames[], what: (root: Root) => Effect.Effect<A, never, Node.Current>
): readonly A[] {
  const running = open(game)
  let state = running.start(here, 1)
  return inputs.map(input => {
    state = running.tick(state, input)
    return (state.game as unknown as Node.View<Root>).read(what)
  })
}

/** Load a checkpoint at every tick, and go back to every tick after running to the end. */
export function everywhere(game: AnyGame<any>, inputs: readonly Frames[]) {
  const running = open(game), end = save(running, run(running, running.start(here, 1), inputs))
  let state = running.start(here, 1)
  inputs.forEach((input, at) => {
    const other = open(game), rest = inputs.slice(at)
    expect(save(other, run(other, load(other, save(running, state)), rest)), `loaded at ${at}`).toBe(end)
    run(running, state, rest)
    state = running.tick(state, input)
  })
  expect(save(running, state), "after every rollback").toBe(end)
}
