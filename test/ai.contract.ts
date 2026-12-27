import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Behavior } from "arcadekit/ai"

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
// @ts-expect-error the tree goes on while something is so, and not for a time
Behavior.make(Behavior.wait("Wait", "1 second"), { while: 1 })

class Robot extends Node.Service<Robot>()("Robot", {
  make: Effect.gen(function*() {
    const mind = yield* Behavior.make(plan)
    const active: Effect.Effect<"Wait" | "Work" | null> = mind.active
    return { active, mind }
  })
}) {}
// @ts-expect-error Dock is not in scope
Session.run(Node.simulation(Robot))
const Yard = Node.implement(Dock, {
  make: Effect.gen(function*() {
    yield* Robot.add("Robot")
    return { open: Effect.succeed(true) }
  })
})
Session.run(Node.simulation(Yard))

// A page sees what the robot does, and cannot make it do anything.
declare const seen: Node.Observed<typeof Robot>
const doing: Effect.Effect<"Wait" | "Work" | null> = seen.mind.active
void doing
// @ts-expect-error a page does not start it over
void seen.mind.restart
