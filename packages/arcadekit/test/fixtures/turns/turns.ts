/**
 * Orchard Draft: a turn-based game against a bot, and the page that shows it.
 *
 * `Orchard` is the draft. It is the authority on whose turn it is and announces each harvest. `Hare` is the bot below
 * it. `Table` is this machine's screen: it turns a key into the choice a tapped card makes, and keeps the harvest screen
 * it shows between rounds. `Parlor` deals a new draft as a new table.
 */
import { Effect, Option, Result, Schema } from "effect"
import { Input, Message, Node, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Turns } from "arcadekit/turns"

export const fruit = ["Apple", "Pear", "Plum"] as const
const Fruit = Schema.Literals(fruit)
export type Fruit = typeof Fruit.Type
export const Draft = Turns.define({
  name: "Orchard", players: ["Fox", "Hare"], rounds: 3,
  phases: [{ id: "Predict", mode: "simultaneous" }, { id: "Pick" }],
  decision: Fruit
})
type Seat = typeof Draft.player.Type
type Pair = Readonly<Record<Seat, Fruit | null>>
/** All there is to see of a draft. */
export interface Model {
  readonly turns: typeof Draft.schema.Type
  readonly guesses: Pair
  readonly picks: Pair
  readonly left: Fruit | null
  readonly scores: Readonly<Record<Seat, number>>
}
const empty: Pair = { Fox: null, Hare: null }
export const prices = [
  { Apple: 3, Pear: 2, Plum: 1 }, { Apple: 1, Pear: 3, Plum: 2 }, { Apple: 2, Pear: 1, Plum: 3 }
] as const
export const bonus = 4
class Submitted extends Message.make("Submitted", { choice: Draft.submission }) {}
class Unavailable extends Message.make("Unavailable") {}
class Denied extends Message.make("Denied", { reason: Draft.failure }) {}
/** Both players have picked, so one fruit stayed on the tree and the round is scored. */
class Harvested extends Message.make("Harvested", { left: Fruit }) {}

/**
 * Keep this fruit, or predict the one nobody will. The draft fills in the turn, because input already belongs to one
 * tick and a client that had to echo the turn would only be guessing at it.
 */
export class Choose extends Message.player("Draw.Choose", { decision: Fruit }) {}

/** Keys for the three cards, the harvest screen and a fresh draft. The view's buttons raise the last two themselves. */
export const Keys = Input.actions("Orchard", {
  Apple: Input.button(),
  Pear: Input.button(),
  Plum: Input.button(),
  Next: Input.button(),
  Restart: Input.button()
})
export const DefaultKeys = Input.bind(Keys, {
  Apple: [Input.key("Digit1")],
  Pear: [Input.key("Digit2")],
  Plum: [Input.key("Digit3")],
  Next: [Input.key("Enter")],
  Restart: [Input.key("KeyR")]
})

/** The bot uses only its own prediction, the visible picks and this round's prices. */
export function hare(m: Model): Fruit {
  const { phase, round } = Draft.view(m.turns)
  const pricesNow = prices[round - 1]!
  return phase === "Predict" ? fruit[(round + 1) % 3]! :
    fruit.filter(f => f !== m.picks.Fox && f !== m.guesses.Hare).sort((a, b) => pricesNow[b] - pricesNow[a])[0]!
}

/** What the Hare asks of the draft it plays in. */
export class Orchard extends Node.Contract<Orchard, {
  readonly draft: Effect.Effect<Model>
  /** Play one decision for one player, and say why when the draft refuses it. */
  readonly play: (player: Seat, decision: Fruit) => Effect.Effect<Option.Option<Turns.Failure>>
}>()("OrchardDraft") {}

/** The Hare answers as soon as the draft waits for it, which in a simultaneous phase is before the Fox decides. */
class Hare extends Node.Service<Hare>()("Hare", {
  make: () => Node.process(Effect.gen(function*() {
    const orchard = yield* Orchard
    let now = yield* orchard.draft
    while (Draft.view(now.turns).pending.includes("Hare")) {
      if (Option.isSome(yield* orchard.play("Hare", hare(now)))) return
      now = yield* orchard.draft
    }
  }))
}) {}

export const OrchardDraft = Node.implement(Orchard, {
  make: Effect.fnUntraced(function*() {
    const turns = yield* Node.state(Draft.initial())
    const guesses = yield* Node.state(empty)
    const picks = yield* Node.state(empty)
    const left = yield* Node.state<Fruit | null>(null)
    const scores = yield* Node.state<Model["scores"]>({ Fox: 0, Hare: 0 })
    const harvested = yield* Node.signal<Fruit>()
    const draft = Effect.all({
      turns: turns.get, guesses: guesses.get, picks: picks.get, left: left.get, scores: scores.get
    })
    const reward = (player: Seat, points: number) => scores.update(now => ({ ...now, [player]: now[player] + points }))

    const play = Effect.fnUntraced(function*(player: Seat, decision: Fruit) {
      const before = yield* turns.get, choice = { turn: Draft.view(before).turn, player, decision }
      const result = Draft.submit(before, choice)
      if (Result.isFailure(result)) return Option.some(result.failure)
      const { state, resolved } = result.success
      yield* turns.set(state)
      if (!resolved) return Option.none()
      if (resolved.phase === "Predict") {
        const answers = { ...empty }
        for (const answer of resolved.answers) answers[answer.player] = answer.decision
        yield* guesses.set(answers)
        yield* picks.set(empty)
        yield* left.set(null)
        return Option.none()
      }
      yield* picks.update(now => ({ ...now, [player]: decision }))
      yield* reward(player, prices[resolved.round - 1]![decision])
      const taken = yield* picks.get
      if (!taken.Fox || !taken.Hare) return Option.none()
      const rest = fruit.find(f => f !== taken.Fox && f !== taken.Hare)!
      const guessed = yield* guesses.get
      for (const who of Draft.players) if (guessed[who] === rest) yield* reward(who, bonus)
      // Set next round's order before committing the last pick. Ties alternate the lead.
      const { Fox, Hare } = yield* scores.get
      const first = Fox === Hare ? (resolved.round % 2 ? "Hare" : "Fox") : Fox < Hare ? "Fox" : "Hare"
      yield* turns.set(Result.getOrThrow(Draft.submit(Draft.initiative(before, { [first]: 1 }), choice)).state)
      yield* left.set(rest)
      yield* harvested.emit(rest)
      return Option.none()
    })

    yield* Hare.add("Hare")
    yield* Node.connect(harvested, rest => Node.announce(new Harvested({ left: rest })))
    yield* Node.connect(Node.told(Choose), Effect.fnUntraced(function*({ decision }) {
      const now = yield* draft, { phase, turn } = Draft.view(now.turns)
      if (phase === "Pick" && Object.values(now.picks).includes(decision)) return yield* Node.announce(new Unavailable())
      const refused = yield* play("Fox", decision)
      if (Option.isSome(refused)) return yield* Node.announce(new Denied({ reason: refused.value }))
      yield* Node.announce(new Submitted({ choice: { turn, player: "Fox", decision } }))
    }))
    return { draft, play }
  })
})

export const OrchardGame = Node.simulation(OrchardDraft, {
  accepts: [Choose], players: 1, emits: [Submitted, Denied, Unavailable, Harvested]
})

export class Table extends Node.Service<Table>()("Table", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Draft", OrchardGame)
    const summary = yield* Node.state(false)

    // The draft refuses a fruit that is taken or a turn that is not the Fox's. The table only covers the cards.
    for (const decision of fruit) {
      yield* Node.connect(Seat.anyone.pressed(Keys[decision]), Effect.fnUntraced(function*() {
        if (!(yield* summary.get)) yield* Seat.of(Seat.first).tell(new Choose({ decision }))
      }))
    }
    // Leaving the harvest screen deals a new draft once this one is over.
    yield* Node.connect(Seat.anyone.pressed(Keys.Next), Effect.fnUntraced(function*() {
      if (!(yield* summary.get)) return
      const { turns } = Option.getOrThrow(yield* match.read(orchard => orchard.draft))
      if (Draft.view(turns).finished) yield* Seat.of(Seat.first).press(Keys.Restart)
      else yield* summary.set(false)
    }))
    // The harvest screen opens once the draft has confirmed the round, so no round is summarized twice.
    yield* Node.connect(match.heard(Harvested), () => summary.set(true))
    return { match, summary: summary.get }
  })
}) {}

export class Parlor extends Node.Service<Parlor>()("Parlor", {
  make: Effect.fnUntraced(function*() {
    const tables = yield* Node.group("Tables", Table)
    yield* tables.spawn()
    yield* Node.connect(Seat.anyone.pressed(Keys.Restart), () => Effect.andThen(tables.free(), tables.spawn()))
  })
}) {}

// ---------------------------------------------------------------------------------------------------------------------
// The screen. One HTML view of the table, which reads the draft it holds. The cards are buttons that make the draft's
// choice, and three keys of the table make the same one, so a tap and a keypress do the same thing.
// ---------------------------------------------------------------------------------------------------------------------

const ink = "#392d28"
const skins = [
  ["#fc6651", "#cc3331", "M90 54C54 33 19 56 28 104Q40 162 74 153Q90 148 106 153C138 161 161 99 151 72Q137 36 90 54Z"],
  ["#c6d956", "#7fa63c", "M90 35C59 35 70 66 45 90C8 136 55 161 90 157C138 161 167 127 136 90C111 63 121 35 90 35Z"],
  ["#aa86ea", "#7148af", "M90 46C55 36 26 67 33 108C40 145 72 161 100 153C164 143 164 48 117 44Q104 41 90 46Z"]
] as const
const pelts = {
  Fox: ["#fa9350", "#fff1ce", "M13 32L9 8L30 20Q40 17 50 20L71 8L67 32Q73 41 74 54Q40 91 6 54Q7 41 13 32Z",
    "M9 53Q19 40 40 57Q61 40 71 53Q40 87 9 53"],
  Hare: ["#fff7de", "#fea496", "M20 30C-7 -5 26 -10 33 23H47C54 -10 87 -5 60 30C92 85 -12 85 20 30Z",
    "M25 24Q11 1 22 11L29 24M55 24Q69 1 58 11L51 24"]
} as const

export const TableView = Browser.node(Table, Effect.fnUntraced(function*(h, table) {
  /** One fruit, drawn from its silhouette: a body, a shadow clipped to it, a stalk, a leaf and a face. */
  const fruitArt = (at: number) => {
    const [base, shadow, shape] = skins[at]!
    return h.svg.attrs({ viewBox: "0 0 180 180", "aria-hidden": "true" }).children(
      h.defs(h.clipPath.attrs({ id: "shape" + at }).children(h.path.attrs({ d: shape }))),
      h.ellipse.attrs({ cx: "90", cy: "155", rx: "51", ry: "8", fill: "#502610", opacity: ".16" }),
      h.g.attrs({
        stroke: ink, "stroke-width": "4", "stroke-linecap": "round", "stroke-linejoin": "round"
      }).children(
        h.path.attrs({ fill: base, d: shape }),
        h.path.attrs({
          fill: shadow, stroke: "none", "clip-path": `url(#shape${at})`,
          d: "M134 40C148 136 63 158 14 104V170H170V40"
        }),
        h.path.attrs({ fill: "none", d: shape }),
        h.path.attrs({ fill: "none", "stroke-width": "6", d: `M90 ${at === 1 ? 42 : 59}Q93 29 79 17` }),
        h.path.attrs({ fill: "#498c52", d: "M90 38Q98 7 136 15Q124 46 90 38Z" }),
        h.path.attrs({
          fill: "none", stroke: "#fffce8", "stroke-width": "8", opacity: ".65",
          d: at === 1 ? "M86 51L81 65" : "M51 82 Q54 68 67 66"
        }),
        h.ellipse.attrs({ fill: ink, cx: "67", cy: "106", rx: "2", ry: "5" }),
        h.ellipse.attrs({ fill: ink, cx: "112", cy: "106", rx: "2", ry: "5" }),
        h.path.attrs({ fill: "none", d: "M83 111Q90 120 97 111" })
      ),
      h.path.attrs({ fill: "#fff", d: "M139 30l4 10 10 4-10 4-4 11-4-11-10-4 10-4z" })
    )
  }

  /** The head beside a score. The Fox is the player; the Hare is the bot inside the draft. */
  const pelt = (who: "Fox" | "Hare") => {
    const [coat, inner, head, mark] = pelts[who]
    return h.svg.attrs({ viewBox: "0 0 80 80", "aria-hidden": "true" }).children(
      h.g.attrs({ stroke: "#412c20", "stroke-width": "3.2", "stroke-linejoin": "round", fill: coat }).children(
        h.path.attrs({ d: head }),
        h.path.attrs({ fill: inner, stroke: "none", d: mark }),
        h.path.attrs({
          d: "M36 51h8l-4 4zM26 40v5M54 40v5", "stroke-width": "4", "stroke-linecap": "round", fill: "#412c20"
        })
      )
    )
  }

  const draft = Option.getOrUndefined(yield* table.match.predicted(orchard => orchard.draft)), summary = yield* table.summary
  if (draft === undefined) return h.main(h.header(h.h1("Orchard ", h.em("Draft"))))
  const { guesses, left, picks, scores, turns } = draft
  const { finished, phase, round } = Draft.view(turns)
  const shown = summary && !finished ? round - 1 : round
  const predict = phase === "Predict" && !summary

  const player = (who: "Fox" | "Hare") => {
    const guess = guesses[who]
    return h.div.attrs({ class: "player " + who.toLowerCase() }).children(
      pelt(who),
      h.div(
        h.strong(who === "Fox" ? "You · Fox" : "Hare"),
        h.span.attrs({ id: who + "Guess" }).children(
          predict ? "Thinking…" : "Predicted " + guess + (summary && left === guess ? " +" + bonus : "")
        )
      ),
      h.b.attrs({ id: who }).children(String(scores[who]))
    )
  }

  const card = (at: number) => {
    const f = fruit[at]!
    const owner = predict ? null : picks.Fox === f ? "You" : picks.Hare === f ? "Hare" : null
    return h.button.key(f)
      .attrs({ id: f, class: owner === null ? "card" : "card taken" })
      .disabled(summary || owner !== null)
      .on("click", new Choose({ decision: f }))
      .children(
        h.b.attrs({ id: f + "Price" }).children("+" + prices[shown - 1]![f]),
        fruitArt(at),
        h.strong(f),
        h.span.attrs({ id: f + "Note" }).children(
          owner !== null ? owner + " picked" : summary ? "Left over" : predict ? "Predict" : "Pick"
        )
      )
  }

  return h.main(
    h.header(
      h.h1("Orchard ", h.em("Draft")),
      h.button.attrs({ id: "reset" }).on("click", Keys.Restart).children("↻ Restart")
    ),
    h.section(
      h.div.attrs({ class: "scores" }).children(player("Fox"), player("Hare")),
      h.div.attrs({ role: "status" }).children(
        h.p.attrs({ class: "stage" }).children(
          h.span.attrs({ id: "round" }).children("Round " + shown + " of 3"),
          " · ",
          h.span.attrs({ id: "phase" }).children(
            finished ? "Results" : summary ? "Harvest" : predict ? "Predict" : "Pick"
          )
        ),
        h.h2.attrs({ id: "prompt" }).children(
          finished
            ? scores.Fox > scores.Hare ? "You win!" : scores.Hare > scores.Fox ? "Hare wins!" : "A perfect tie!"
            : summary
            ? "The " + left!.toLowerCase() + " stayed behind"
            : predict
            ? "Which fruit will be left?"
            : "Pick one fruit to keep"
        ),
        h.p.attrs({ id: "hint" }).children(
          summary
            ? "Correct predictions earn " + bonus + " bonus points."
            : predict
            ? "Both players predict before either picks. Guess right for +" + bonus + " points."
            : turns.order[0] === "Fox"
            ? "You pick first. Hare will take one of the other two."
            : "Hare picked first. Choose from the two remaining fruits."
        )
      ),
      h.div.attrs({ class: "cards" }).children(card(0), card(1), card(2)),
      h.footer(
        summary && h.button.attrs({ id: "next" })
          .on("click", finished ? Keys.Restart : Keys.Next)
          .children(finished ? "Play again" : "Next round →"),
        !summary && h.p.attrs({ id: "keys" }).children(
          "Tap a fruit or press ", h.kbd("1"), " ", h.kbd("2"), " ", h.kbd("3")
        )
      )
    )
  )
}))

export const ParlorView = Browser.node(Parlor, h => h.div(...h.nodes(TableView)))
