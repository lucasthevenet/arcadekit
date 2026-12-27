/**
 * The Last Ferry: a game that holds a conversation and a quest journal, and the keeper's desk on the page around it,
 * which turns keys into answers and explains the ones the captain refused.
 */
import { Effect, Option, Result, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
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

/** What the game shows of a night, which is also all a save needs. */
export const night = Schema.Struct({ radio: Radio.schema, log: Log.schema, badges: Schema.Int })
export type Night = typeof night.Type
export const context = (m: Night) => ({
  lit: Log.status(m.log, "Beacons") === "Ready",
  dock: Log.status(m.log, "Crossing") === "Ready"
})
export function route(m: Night): readonly Lamp[] | undefined {
  switch (m.radio.node) {
    case "cove": case "coveEnd": return ["B", "A", "C"]
    case "village": case "villageEnd": return ["C", "B", "A"]
  }
}
export const signals = (m: Night) => Log.view(m.log, "Crossing").objectives[0]!.current

class Answered extends Message.make("Answered", { reply: Radio.reply }) {}
class Accepted extends Message.make("Accepted", { quest: Log.id }) {}
export class Claimed extends Message.make("Claimed", { quest: Log.id }) {}
class Flashed extends Message.make("Flashed", { lamp, target: Log.objective }) {}
class Restarted extends Message.make("Restarted") {}
class RadioBlocked extends Message.make("RadioBlocked", { reason: Radio.failure }) {}
class QuestBlocked extends Message.make("QuestBlocked", { reason: Log.failure }) {}
class WaitForOrders extends Message.make("WaitForOrders") {}
class WrongSignal extends Message.make("WrongSignal", { expected: lamp }) {}

/** What a keeper does on the pier. The page's buttons raise it, and so do the number and letter keys of the desk. */
export const Watch = Input.actions("Watch", {
  Restart: Input.button()
})
export const WatchKeys = Input.bind(Watch, { Restart: [Input.key("KeyR")] })
export class Answer extends Message.player("Watch.Answer", { reply: Radio.reply }) {}
export class Signal extends Message.player("Watch.Signal", { lamp }) {}

export class Ferry extends Node.Service<Ferry>()("LastFerry", {
  make: Effect.fnUntraced(function*() {
    const radio = yield* Node.state(Radio.initial())
    const log = yield* Node.state(Log.initial())
    const badges = yield* Node.state(0)
    const night = Effect.all({ radio: radio.get, log: log.get, badges: badges.get })

    yield* Node.connect(Player.anyone.told(Answer), Effect.fnUntraced(function*({ data: { reply } }) {
      const now = yield* night
      const response = Radio.respond(now.radio, reply, context(now))
      if (Result.isFailure(response)) return yield* Node.announce(new RadioBlocked({ reason: response.failure }))
      const answered = Effect.andThen(radio.set(response.success), Node.announce(new Answered({ reply })))
      // A rejected journal edit leaves the conversation at the original line.
      const accept = Effect.fnUntraced(function*(quest: typeof Log.id.Type) {
        const edit = Log.accept(now.log, quest)
        if (Result.isFailure(edit)) return yield* Node.announce(new QuestBlocked({ reason: edit.failure }))
        yield* answered
        yield* log.set(edit.success)
        yield* Node.announce(new Accepted({ quest }))
      })
      const claim = Effect.fnUntraced(function*(quest: typeof Log.id.Type) {
        const edit = Log.claim(now.log, quest)
        if (Result.isFailure(edit)) return yield* Node.announce(new QuestBlocked({ reason: edit.failure }))
        yield* answered
        yield* log.set(edit.success)
        yield* badges.update(n => n + 1)
        yield* Node.announce(new Claimed({ quest }))
      })
      switch (reply.choice) {
        case "help": return yield* accept("Beacons")
        case "bell": return yield* claim("Beacons")
        case "village": case "cove": return yield* accept("Crossing")
        case "dock": return yield* claim("Crossing")
        default: return yield* answered
      }
    }))
    yield* Node.connect(Player.anyone.told(Signal), Effect.fnUntraced(function*({ data: { lamp } }) {
      const now = yield* night
      const lighting = Log.status(now.log, "Beacons") === "Active"
      const path = route(now)
      if (!lighting) {
        if (!path || Log.status(now.log, "Crossing") !== "Active") return yield* Node.announce(new WaitForOrders())
        const expected = path[signals(now)]!
        if (lamp !== expected) return yield* Node.announce(new WrongSignal({ expected }))
      }
      const target = lighting ? { quest: "Beacons", objective: lamp } as const :
        { quest: "Crossing", objective: "signals" } as const
      const result = Log.advance(now.log, target)
      if (Result.isFailure(result)) return yield* Node.announce(new QuestBlocked({ reason: result.failure }))
      yield* log.set(result.success)
      yield* Node.announce(new Flashed({ lamp, target }))
    }))
    yield* Node.connect(Player.anyone.pressed(Watch.Restart), () => Effect.andThen(
      Effect.all([radio.set(Radio.initial()), log.set(Log.initial()), badges.set(0)]), Node.announce(new Restarted())
    ))
    return { night }
  })
}) {}

export const FerryGame = Node.simulation(Ferry, {
  input: [Watch], accepts: [Answer, Signal],
  emits: [Answered, Accepted, Claimed, RadioBlocked, QuestBlocked, Flashed, WaitForOrders, WrongSignal, Restarted],
  shows: { model: night, read: ferry => ferry.night }
})

export const Keys = Input.actions("Keeper", {
  First: Input.button(),
  Second: Input.button(),
  A: Input.button(),
  B: Input.button(),
  C: Input.button()
})
export const DefaultKeys = Input.bind(Keys, {
  First: [Input.key("Digit1")],
  Second: [Input.key("Digit2")],
  A: [Input.key("KeyA")],
  B: [Input.key("KeyB")],
  C: [Input.key("KeyC")]
})

/** What the keeper can say now, in the order the page and the number keys offer it. */
export function answers(m: Night) {
  const { choices, next, ended } = Radio.view(m.radio, context(m))
  return [
    ...choices.map(({ reply, text, enabled }) => ({ id: reply.choice!, text, enabled, input: new Answer({ reply }) })),
    ...(next ? [{ id: "next", text: "Back to the captain", enabled: true, input: new Answer({ reply: next }) }] : []),
    ...(ended ? [{ id: "again", text: "Play again", enabled: true, input: Watch.Restart }] : [])
  ]
}
/** Whether a buoy can be tapped: a dark one while lighting, any of them while guiding the ferry in. */
export function ringable(m: Night, lamp: Lamp) {
  const { status, objectives } = Log.view(m.log, "Beacons")
  return Log.status(m.log, "Crossing") === "Active" ||
    status === "Active" && objectives.find(o => o.id === lamp)!.current === 0
}

const confused = "Check the captain’s latest instructions."

export class Desk extends Node.Service<Desk>()("Desk", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Ferry", FerryGame)
    /** Why the last answer or signal was turned down, until one is taken. */
    const refusal = yield* Node.state("")

    for (const [at, key] of [Keys.First, Keys.Second].entries()) {
      yield* Node.connect(Seat.anyone.pressed(key), Effect.fnUntraced(function*() {
        const answer = Option.map(yield* match.model, now => answers(now)[at])
        if (Option.isNone(answer) || !answer.value?.enabled) return
        const { input } = answer.value, seat = Seat.of(Seat.first)
        yield* "_tag" in input ? seat.tell(input) : seat.press(input)
      }))
    }
    for (const lamp of lamps) {
      yield* Node.connect(Seat.anyone.pressed(Keys[lamp]), Effect.fnUntraced(function*() {
        if (Option.exists(yield* match.model, now => ringable(now, lamp))) yield* Seat.of(Seat.first).tell(new Signal({ lamp }))
      }))
    }
    for (const taken of [Answered, Flashed, Restarted]) yield* Node.connect(match.heard(taken), () => refusal.set(""))
    for (const refused of [RadioBlocked, QuestBlocked, WaitForOrders]) {
      yield* Node.connect(match.heard(refused), () => refusal.set(confused))
    }
    yield* Node.connect(match.heard(WrongSignal), ({ expected }) =>
      refusal.set("Try buoy " + expected + " next. Follow the chart from left to right."))
    return { match, refusal: refusal.get }
  })
}) {}
