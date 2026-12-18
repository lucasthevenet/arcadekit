import { Result, Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
import { Dialogue } from "arcadekit/dialogue"
import { Quest } from "arcadekit/quests"

export const lamps = ["A", "B", "C"] as const
export type Lamp = typeof lamps[number]
const lamp = Schema.Literals(lamps)
export const Log = Quest.define({
  name: "NightWatch",
  quests: {
    Beacons: { objectives: { A: 1, B: 1, C: 1 } },
    Crossing: { requires: ["Beacons"], objectives: { signals: 3 } }
  }
})
const guard = Schema.Struct({ lit: Schema.Boolean, dock: Schema.Boolean })
const speaker = "Moss"
const crossing = (port: string, to: "coveEnd" | "villageEnd") => ({
  speaker, text: "Flash the buoys in the order on the chart. That’ll guide us to " + port + ".",
  choices: [{ id: "dock", text: "Bring her in", to,
    when: ({ dock }: typeof guard.Type) => dock }]
} as const)

export const Radio = Dialogue.define({
  name: "FerryRadio", initial: "welcome", context: guard,
  nodes: {
    welcome: {
      speaker, text: "Evening, keeper! The storm blew out our buoys. Can you light the way for the last ferry?",
      choices: [
        { id: "help", text: "I’ll light them", to: "lights" },
        { id: "ask", text: "Who’s aboard?", to: "passengers", once: true }
      ]
    },
    passengers: {
      speaker, text: "A baker, a fiddler and six sleepy ducklings. They’ve been out here since sundown.",
      next: "welcome"
    },
    lights: {
      speaker, text: "Tap each of the three buoys to light its lantern. Ring the bell when all three are glowing.",
      choices: [{ id: "bell", text: "Ring the bell", to: "chart", when: ({ lit }) => lit }]
    },
    chart: {
      speaker, text: "There’s the bell! Two stops tonight. Which shore should we visit first?",
      choices: [
        { id: "cove", text: "Moon Cove", to: "cove" },
        { id: "village", text: "Bellwick Village", to: "village" }
      ]
    },
    cove: crossing("Moon Cove", "coveEnd"),
    village: crossing("Bellwick Village", "villageEnd"),
    coveEnd: {
      speaker, text: "Safe in Moon Cove! The ducklings barely woke up. Look, their mum’s waiting on the pier."
    },
    villageEnd: {
      speaker, text: "We made it to Bellwick! The fiddler’s playing on the pier and the baker saved us two warm buns."
    }
  }
})

const model = Schema.Struct({ radio: Radio.schema, log: Log.schema, badges: Schema.Int })
export type Model = typeof model.Type
const start = (): Model => ({ radio: Radio.initial(), log: Log.initial(), badges: 0 })
export const context = (m: Model) => ({
  lit: Log.status(m.log, "Beacons") === "Ready",
  dock: Log.status(m.log, "Crossing") === "Ready"
})
export function route(m: Model): readonly Lamp[] | undefined {
  switch (m.radio.node) {
    case "cove": case "coveEnd": return ["B", "A", "C"]
    case "village": case "villageEnd": return ["C", "B", "A"]
  }
}
export const signals = (m: Model) => Log.view(m.log, "Crossing").objectives[0]!.current

class Answered extends Event.make("Answered", { reply: Radio.reply }) {}
class Accepted extends Event.make("Accepted", { quest: Log.id }) {}
export class Claimed extends Event.make("Claimed", { quest: Log.id }) {}
class Flashed extends Event.make("Flashed", { lamp, target: Log.objective }) {}
class Restarted extends Event.make("Restarted") {}
class RadioBlocked extends Rejection.make("RadioBlocked", { reason: Radio.failure }) {}
class QuestBlocked extends Rejection.make("QuestBlocked", { reason: Log.failure }) {}
class WaitForOrders extends Rejection.make("WaitForOrders") {}
class WrongSignal extends Rejection.make("WrongSignal", { expected: lamp }) {}
export class Answer extends Action.player("Answer", {
  input: { reply: Radio.reply }, events: [Answered, Accepted, Claimed], rejects: [RadioBlocked, QuestBlocked]
}) {}
export class Signal extends Action.player("Signal", {
  input: { lamp }, events: [Flashed], rejects: [QuestBlocked, WaitForOrders, WrongSignal]
}) {}
export class Restart extends Action.make("Restart", { events: [Restarted] }) {}

export const Ferry = Scene.define({
  name: "LastFerry", clock: Tick.fixed(30), model, actions: [Answer, Signal, Restart]
}).logic({
  init: start,
  decide: {
    Answer({ model }, { reply }) {
      const response = Radio.respond(model.radio, reply, context(model))
      if (Result.isFailure(response)) return new RadioBlocked({ reason: response.failure })
      const answered = new Answered({ reply })
      // A rejected journal edit leaves the conversation at the original line.
      const accept = (quest: typeof Log.id.Type) => Result.match(Log.accept(model.log, quest), {
        onFailure: reason => new QuestBlocked({ reason }),
        onSuccess: () => [answered, new Accepted({ quest })]
      })
      const claim = (quest: typeof Log.id.Type) => Result.match(Log.claim(model.log, quest), {
        onFailure: reason => new QuestBlocked({ reason }),
        onSuccess: () => [answered, new Claimed({ quest })]
      })
      switch (reply.choice) {
        case "help": return accept("Beacons")
        case "bell": return claim("Beacons")
        case "village": case "cove": return accept("Crossing")
        case "dock": return claim("Crossing")
        default: return [answered]
      }
    },
    Signal({ model }, { lamp }) {
      const lighting = Log.status(model.log, "Beacons") === "Active"
      const path = route(model)
      if (!lighting) {
        if (!path || Log.status(model.log, "Crossing") !== "Active") return new WaitForOrders()
        const expected = path[signals(model)]!
        if (lamp !== expected) return new WrongSignal({ expected })
      }
      const target = lighting ? { quest: "Beacons", objective: lamp } as const :
        { quest: "Crossing", objective: "signals" } as const
      const result = Log.advance(model.log, target)
      return Result.isFailure(result) ? new QuestBlocked({ reason: result.failure }) : [new Flashed({ lamp, target })]
    },
    Restart: () => [new Restarted()]
  },
  evolve: {
    Answered: (m, { reply }) => ({ ...m, radio: Result.getOrThrow(Radio.respond(m.radio, reply, context(m))) }),
    Accepted: (m, { quest }) => ({ ...m, log: Result.getOrThrow(Log.accept(m.log, quest)) }),
    Flashed: (m, { target }) => ({ ...m, log: Result.getOrThrow(Log.advance(m.log, target)) }),
    Claimed: (m, { quest }) => ({ ...m, log: Result.getOrThrow(Log.claim(m.log, quest)), badges: m.badges + 1 }),
    Restarted: start
  },
  invariants: {
    "One badge per claimed quest": m => m.badges === Log.ids.filter(k => Log.status(m.log, k) === "Completed").length
  }
})
