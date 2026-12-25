import { expect, it } from "@effect/vitest"
import { stances } from "../src/fight/model.ts"
import { moveIds } from "../src/fight/moves.ts"

// `Fighter.action` holds either a stance or a move, so a name in both lists would make getting up count as an attack.
// The stance of a fighter who gets up is "wake". "rise" is the rising attack.
it("no stance shares its name with a move", () => {
  const moves: readonly string[] = moveIds
  expect(stances.filter(stance => moves.includes(stance))).toEqual([])
})
