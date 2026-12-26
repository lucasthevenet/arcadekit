import { Schema } from "effect"
import { Behavior } from "arcadekit/ai"

const robot = Behavior.tree({
  name: "Robot", board: Schema.Struct({ load: Schema.Int }), input: Schema.Struct({ open: Schema.Boolean })
}, b => b.when(({ input }) => input.open,
  b.action("Pick up", ({ board, elapsed, running }) => running({ load: board.load + elapsed }))
))
const state = robot.initial({ load: 0 })
const work = robot.step(state, { open: true })
const result: number = work.state.board.load
void result
// @ts-expect-error wrong signal
robot.step(state, { open: 1 })
// @ts-expect-error input required
robot.step(state)
// @ts-expect-error invalid board
robot.initial({ load: true })
// @ts-expect-error read-only board
work.state.board.load++
const wait = Behavior.tree({ name: "Idle", board: Schema.Int }, b => b.wait("Sleep", 5))
wait.step(wait.initial(0))
// @ts-expect-error the tree takes no input
wait.step(wait.initial(0), {})
// @ts-expect-error wrong tree
wait.step(state)
Behavior.tree({ name: "Invalid", board: Schema.Int }, b =>
  // @ts-expect-error messages must be synchronous
  b.action("Test", async ({ success }) => success())
)
Behavior.tree({ name: "Invalid", board: Schema.Int }, b =>
  // @ts-expect-error messages must keep the board schema
  b.action("Test", ({ success }) => success("wrong"))
)
const leaf: "Pick up" | null = work.state.active
void leaf
const plan = Behavior.tree({ name: "Steps", board: Schema.Int }, b =>
  b.priority(b.when(() => true, b.sequence(b.wait("Wait", 1), b.action("Work", $ => $.success()))),
    b.condition("Done", () => true)))
const leaves: readonly ("Wait" | "Work" | "Done")[] = plan.leaves
void leaves
