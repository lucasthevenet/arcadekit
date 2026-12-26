import { Effect, Schema } from "effect"
import { Message, Node, Session } from "arcadekit"
import { Component } from "arcadekit/ecs"
import { Behavior, Statechart } from "arcadekit/ai"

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

class Dock extends Node.Contract<Dock, { readonly open: Effect.Effect<boolean> }>()("Dock") {}
const open = Effect.flatMap(Dock, dock => dock.open)
const plan = Behavior.priority(
  Behavior.when(open, Behavior.sequence(Behavior.wait("Wait", "1 second"), Behavior.action("Work", Effect.void))),
  Behavior.condition(Effect.succeed(true))
)
const named: Behavior.Task<"Wait" | "Work", Dock> = plan
void named
// @ts-expect-error a task of the tree is missing
const fewer: Behavior.Task<"Wait", Dock> = plan
void fewer
// @ts-expect-error the tree asks for a Dock
const alone: Behavior.Task<"Wait" | "Work"> = plan
void alone

// Status needs no help from the writer, in a generator, a branch or a function of the time.
Behavior.action("Walk", Effect.gen(function*() { return (yield* open) ? "Success" : "Running" }))
Behavior.action("Walk", Effect.map(open, there => there ? "Success" : "Failure"))
Behavior.action("Walk", elapsed => Effect.succeed(elapsed < 2 ? "Running" : "Success"))
// @ts-expect-error not a status
Behavior.action("Walk", Effect.succeed("Done"))
// @ts-expect-error whether something is true is not how it went
Behavior.action("Walk", open)
// @ts-expect-error a task that can fail with an error has to say what happens then
Behavior.action("Walk", Effect.fail("no"))
// @ts-expect-error a guard says yes or no
Behavior.when(Effect.succeed(1), Behavior.wait("Wait", "1 second"))
// @ts-expect-error a tree has tasks
Behavior.sequence()

class Robot extends Node.Service<Robot>()("Robot", {
  make: Effect.gen(function*() {
    const mind = yield* Behavior.make(plan)
    yield* Node.process(mind.tick)
    const active: Effect.Effect<"Wait" | "Work" | null> = mind.active
    return { active, mind }
  })
}) {}
// @ts-expect-error Dock is not in scope
Session.local(Node.simulation(Robot))
const Yard = Node.implement(Dock, {
  make: Effect.gen(function*() {
    yield* Robot.add("Robot")
    return { open: Effect.succeed(true) }
  })
})
Session.local(Node.simulation(Yard))

// A page sees what the robot does, and cannot make it do anything.
declare const seen: Node.Observed<typeof Robot>
const doing: Effect.Effect<"Wait" | "Work" | null> = seen.mind.active
void doing
// @ts-expect-error a page does not run the tree
void seen.mind.tick
