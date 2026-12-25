import { Schema } from "effect"
import { Message } from "arcadekit"
import { Component } from "arcadekit"
import { BehaviorTree, Statechart } from "arcadekit/ai"

class Signal extends Message.make("Signal", { strength: Schema.Int }) {}
class Reset extends Message.make("Reset") {}
const mode = Statechart.make({
  name: "Beacon", initial: "Off", accepts: [Signal, Reset],
  states: {
    Off: { on: { Signal: { target: "On", when: e => e.strength > 0 } } },
    On: { after: { ticks: 12, target: "Off" }, on: { Reset: "Off" } }
  }
})
const frame = mode.send(mode.initial(), new Signal({ strength: 1 }))
const key: "On" | "Off" = frame.state.value
mode.matches(frame.state, key)
Component.value("Mode", mode.schema)
// @ts-expect-error another message type
mode.send(frame.state, { _tag: "Tick" })
// @ts-expect-error the strength field is required
mode.send(frame.state, { _tag: "Signal" })
// @ts-expect-error inactive and active states must be declared
mode.matches(frame.state, "Dim")
// @ts-expect-error immutable state
frame.state.elapsed++
Statechart.make({
  name: "Lamp", initial: "Off", accepts: [Signal],
  // @ts-expect-error missing target
  states: { Off: { on: { Signal: "On" } } }
})
Statechart.make({
  name: "Lamp", initial: "Off", accepts: [Signal],
  // @ts-expect-error unregistered message
  states: { Off: { on: { Reset: "Off" } } }
})
Statechart.make({
  name: "Switch", initial: "Off", accepts: [Signal, Reset],
  // @ts-expect-error guards narrow to their message
  states: { Off: { on: { Reset: { target: "Off", when: e => e.strength > 0 } } } }
})

const robot = BehaviorTree.make({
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
const wait = BehaviorTree.make({ name: "Idle", board: Schema.Int }, b => b.wait("Sleep", 5))
wait.step(wait.initial(0))
// @ts-expect-error the tree takes no input
wait.step(wait.initial(0), {})
// @ts-expect-error wrong tree
wait.step(state)
BehaviorTree.make({ name: "Invalid", board: Schema.Int }, b =>
  // @ts-expect-error messages must be synchronous
  b.action("Test", async ({ success }) => success())
)
BehaviorTree.make({ name: "Invalid", board: Schema.Int }, b =>
  // @ts-expect-error messages must keep the board schema
  b.action("Test", ({ success }) => success("wrong"))
)
const leaf: "Pick up" | null = work.state.active
void leaf
const plan = BehaviorTree.make({ name: "Steps", board: Schema.Int }, b =>
  b.priority(b.when(() => true, b.sequence(b.wait("Wait", 1), b.action("Work", $ => $.success()))),
    b.condition("Done", () => true)))
const leaves: readonly ("Wait" | "Work" | "Done")[] = plan.leaves
void leaves
