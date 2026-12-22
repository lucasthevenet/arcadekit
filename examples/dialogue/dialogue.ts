/**
 * The Last Ferry on the scene tree: one simulation scene holding a conversation and a quest journal, and the
 * keeper's desk around it, which turns keys into answers and explains the ones the captain refused.
 */
import { Result, Schema } from "effect"
import { Event, Input, Message, Scene, Session } from "arcadekit"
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

export const model = Schema.Struct({ radio: Radio.schema, log: Log.schema, badges: Schema.Int })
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
class RadioBlocked extends Event.make("RadioBlocked", { reason: Radio.failure }) {}
class QuestBlocked extends Event.make("QuestBlocked", { reason: Log.failure }) {}
class WaitForOrders extends Event.make("WaitForOrders") {}
class WrongSignal extends Event.make("WrongSignal", { expected: lamp }) {}
export class Answer extends Message.player("Answer", { input: { reply: Radio.reply } }) {}
export class Signal extends Message.player("Signal", { input: { lamp } }) {}
export class Restart extends Message.player("Restart") {}

export const Ferry = Scene.simulation({
  name: "LastFerry", model, messages: [Answer, Signal, Restart],
  events: [
    Answered, Accepted, Claimed, RadioBlocked, QuestBlocked, Flashed, WaitForOrders,
    WrongSignal, Restarted
  ],
  shares: ({ model }) => model,
  invariants: {
    "One badge per claimed quest": ({ model: m }) =>
      m.badges === Log.ids.filter(quest => Log.status(m.log, quest) === "Completed").length
  }
})

export const FerryLogic = Ferry.logic({
  init: start,
  update: {
    Answer($, { reply }) {
      const { model } = $
      const response = Radio.respond(model.radio, reply, context(model))
      if (Result.isFailure(response)) return $.emit(new RadioBlocked({ reason: response.failure }))
      // Built in the branch that keeps it: a transition the handler makes and drops is a tick failure.
      const answered = () => $.evolve({ radio: response.success }).emit(new Answered({ reply }))
      // A rejected journal edit leaves the conversation at the original line.
      const accept = (quest: typeof Log.id.Type) => Result.match(Log.accept(model.log, quest), {
        onFailure: reason => $.emit(new QuestBlocked({ reason })),
        onSuccess: log => answered().evolve({ log }).emit(new Accepted({ quest }))
      })
      const claim = (quest: typeof Log.id.Type) => Result.match(Log.claim(model.log, quest), {
        onFailure: reason => $.emit(new QuestBlocked({ reason })),
        onSuccess: log => answered().evolve({ log, badges: n => n + 1 }).emit(new Claimed({ quest }))
      })
      switch (reply.choice) {
        case "help": return accept("Beacons")
        case "bell": return claim("Beacons")
        case "village": case "cove": return accept("Crossing")
        case "dock": return claim("Crossing")
        default: return answered()
      }
    },
    Signal($, { lamp }) {
      const { model } = $
      const lighting = Log.status(model.log, "Beacons") === "Active"
      const path = route(model)
      if (!lighting) {
        if (!path || Log.status(model.log, "Crossing") !== "Active") return $.emit(new WaitForOrders())
        const expected = path[signals(model)]!
        if (lamp !== expected) return $.emit(new WrongSignal({ expected }))
      }
      const target = lighting ? { quest: "Beacons", objective: lamp } as const :
        { quest: "Crossing", objective: "signals" } as const
      const result = Log.advance(model.log, target)
      return Result.isFailure(result) ? $.emit(new QuestBlocked({ reason: result.failure }))
        : $.evolve({ log: result.success }).emit(new Flashed({ lamp, target }))
    },
    Restart: $ => $.set(start()).emit(new Restarted())
  }
})

export const Keys = Input.actions("keeper", {
  first: Input.button([Input.key("Digit1")]),
  second: Input.button([Input.key("Digit2")]),
  a: Input.button([Input.key("KeyA")]),
  b: Input.button([Input.key("KeyB")]),
  c: Input.button([Input.key("KeyC")]),
  restart: Input.button([Input.key("KeyR")])
})

/** What the keeper can say now, in the order the page and the number keys offer it. */
export function answers(m: Model) {
  const { choices, next, ended } = Radio.view(m.radio, context(m))
  return [
    ...choices.map(({ reply, text, enabled }) => ({ id: reply.choice!, text, enabled, message: new Answer({ reply }) })),
    ...(next ? [{ id: "next", text: "Back to the captain", enabled: true, message: new Answer({ reply: next }) }] : []),
    ...(ended ? [{ id: "again", text: "Play again", enabled: true, message: new Restart() }] : [])
  ]
}
/** Which buoys answer the bell rope: the dark ones while lighting, and all of them while guiding the ferry in. */
export function ringable(m: Model, lamp: Lamp) {
  const { status, objectives } = Log.view(m.log, "Beacons")
  return Log.status(m.log, "Crossing") === "Active" ||
    status === "Active" && objectives.find(o => o.id === lamp)!.current === 0
}

/** Why the last answer or signal was turned down, until one is taken. */
export const Desk = Scene.local({ name: "Desk", model: Schema.Struct({ refusal: Schema.String }), input: Keys })
export const DeskLogic = Desk.logic({
  uses: [Scene.optional(Ferry)],
  children: () => ({ ferry: Session.local(FerryLogic) }),
  init: () => ({ refusal: "" }),
  on: {
    LastFerry: {
      Answered: $ => $.set({ refusal: "" }),
      Flashed: $ => $.set({ refusal: "" }),
      Restarted: $ => $.set({ refusal: "" }),
      RadioBlocked: $ => $.set({ refusal: confused }),
      QuestBlocked: $ => $.set({ refusal: confused }),
      WaitForOrders: $ => $.set({ refusal: confused }),
      WrongSignal: ($, { expected }) =>
        $.set({ refusal: "Try buoy " + expected + " next. Follow the chart from left to right." })
    }
  },
  press: {
    first: $ => {
      const answer = said($.get(Ferry), 0)
      return answer ? $.send(Ferry, answer) : $
    },
    second: $ => {
      const answer = said($.get(Ferry), 1)
      return answer ? $.send(Ferry, answer) : $
    },
    a: $ => rung($.get(Ferry), "A") ? $.send(Ferry, new Signal({ lamp: "A" })) : $,
    b: $ => rung($.get(Ferry), "B") ? $.send(Ferry, new Signal({ lamp: "B" })) : $,
    c: $ => rung($.get(Ferry), "C") ? $.send(Ferry, new Signal({ lamp: "C" })) : $,
    restart: $ => $.send(Ferry, new Restart())
  }
})
const confused = "Check the captain’s latest instructions."
function said(m: Model | undefined, at: number) {
  const answer = m && answers(m)[at]
  return answer?.enabled ? answer.message : undefined
}
const rung = (m: Model | undefined, lamp: Lamp) => m !== undefined && ringable(m, lamp)
