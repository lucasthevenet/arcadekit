import type { DuelProps, DuelState, Look } from "../src/fight/model.ts"
import { advance, begin } from "../src/fight/rules.ts"

/** Every tick of a match between two machines. */
export function bout(looks: readonly [Look, Look] = [0, 1], seed = 7): readonly DuelState[] {
  const props: DuelProps = { looks, cpu: [2, 2], training: false, quick: true }
  let state = begin(props)
  let dice = seed
  const roll = () => (dice = (dice * 16807) % 2147483647) / 2147483647
  const states: DuelState[] = [state]
  while (state.phase !== "over" && states.length < 60 * 240) states.push(state = advance(state, props, [0, 0], roll).next)
  return states
}
