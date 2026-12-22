/**
 * Orchard Draft on the scene tree: a turn-based simulation with a bot, under the local scene that shows it.
 *
 * `Orchard` is the replicated draft. It is the authority on whose turn it is, plays the Hare in `step` and emits what
 * happened. `Table` is this machine's screen: it turns a tap or a key into the player's `Choose`, keeps the harvest
 * screen it shows between rounds, and deals a new draft by changing the session's key.
 */
import { Result, Schema } from "effect"
import { Actions, Event, Message, Scene, Session } from "arcadekit"
import { Screen } from "arcadekit/browser"
import { Turns } from "arcadekit/turns"

export const fruit = ["Apple", "Pear", "Plum"] as const
const Fruit = Schema.Literals(fruit)
export type Fruit = typeof Fruit.Type
export const Draft = Turns.define({
  name: "Orchard", players: ["Fox", "Hare"], rounds: 3,
  phases: [{ id: "Predict", mode: "simultaneous" }, { id: "Pick" }],
  decision: Fruit
})
const pair = Schema.Struct({ Fox: Schema.NullOr(Fruit), Hare: Schema.NullOr(Fruit) })
const model = Schema.Struct({
  turns: Draft.schema, guesses: pair, picks: pair, left: Schema.NullOr(Fruit),
  scores: Schema.Struct({ Fox: Schema.Int, Hare: Schema.Int })
})
export type Model = typeof model.Type
type Choice = typeof Draft.submission.Type
const empty = { Fox: null, Hare: null }
export const prices = [
  { Apple: 3, Pear: 2, Plum: 1 }, { Apple: 1, Pear: 3, Plum: 2 }, { Apple: 2, Pear: 1, Plum: 3 }
] as const
export const bonus = 4
const start = (): Model => ({
  turns: Draft.initial(), guesses: empty, picks: empty, left: null, scores: { Fox: 0, Hare: 0 }
})
class Submitted extends Event.make("Submitted", { choice: Draft.submission }) {}
class Unavailable extends Event.make("Unavailable") {}
class Denied extends Event.make("Denied", { reason: Draft.failure }) {}
/** Both players have picked, so one fruit stayed on the tree and the round is scored. */
class Harvested extends Event.make("Harvested", { left: Fruit }) {}

/**
 * Keep this fruit, or predict the one nobody will. The draft fills in the turn, because a player message already
 * belongs to one tick and a client that had to echo the turn would only be guessing at it.
 */
export class Choose extends Message.player("Choose", { input: { decision: Fruit } }) {}

/** What one submission did: the state it left, and the fruit nobody took when it closed a round. */
interface Played {
  readonly model: Model
  readonly harvest: Fruit | null
}

function apply(m: Model, choice: Choice, result: Result.Result.Success<ReturnType<typeof Draft.submit>>): Played {
  const { state: turns, resolved } = result
  if (!resolved) return { model: { ...m, turns }, harvest: null }
  if (resolved.phase === "Predict") {
    const guesses: { Fox: Fruit | null; Hare: Fruit | null } = { ...empty }
    for (const answer of resolved.answers) guesses[answer.player] = answer.decision
    return { model: { ...m, turns, guesses, picks: empty, left: null }, harvest: null }
  }
  const picks = { ...m.picks, [choice.player]: choice.decision }
  const scores = { ...m.scores }
  scores[choice.player] += prices[resolved.round - 1]![choice.decision]
  if (!picks.Fox || !picks.Hare) return { model: { ...m, turns, picks, scores }, harvest: null }
  const left = fruit.find(f => f !== picks.Fox && f !== picks.Hare)!
  for (const player of Draft.players) if (m.guesses[player] === left) scores[player] += bonus
  // Set next round's order before committing the last pick. Ties alternate the lead.
  const { Fox, Hare } = scores
  const first = Fox === Hare ? (resolved.round % 2 ? "Hare" : "Fox") : Fox < Hare ? "Fox" : "Hare"
  const ordered = Draft.initiative(m.turns, { [first]: 1 })
  return {
    model: { ...m, turns: Result.getOrThrow(Draft.submit(ordered, choice)).state, picks, scores, left },
    harvest: left
  }
}

/** Play one decision for one player, or nothing when the draft refuses it. */
const played = (m: Model, player: typeof Draft.player.Type, decision: Fruit): Played | Turns.Failure => {
  const result = Draft.submit(m.turns, { turn: Draft.view(m.turns).turn, player, decision })
  return Result.isFailure(result)
    ? result.failure
    : apply(m, { turn: Draft.view(m.turns).turn, player, decision }, result.success)
}

export const Orchard = Scene.simulation({
  name: "OrchardDraft",
  model,
  messages: [Choose],
  events: [Submitted, Denied, Unavailable, Harvested],
  shares: ({ model }) => model
})

export const OrchardLogic = Orchard.logic({
  init: start,
  update: {
    Choose($, { decision }) {
      const m = $.model
      const view = Draft.view(m.turns)
      if (view.phase === "Pick" && Object.values(m.picks).includes(decision)) return $.emit(new Unavailable())
      const out = played(m, "Fox", decision)
      if ("_tag" in out) return $.emit(new Denied({ reason: out }))
      const settled = $.set(out.model).emit(new Submitted({
        choice: { turn: view.turn, player: "Fox", decision }
      }))
      return out.harvest === null ? settled : settled.emit(new Harvested({ left: out.harvest }))
    }
  },
  // The Hare answers as soon as the draft waits for it, which in a simultaneous phase is before the Fox decides.
  step: $ => {
    let m = $.model
    const harvests: Fruit[] = []
    while (Draft.view(m.turns).pending.includes("Hare")) {
      const out = played(m, "Hare", hare(m))
      if ("_tag" in out) break
      m = out.model
      if (out.harvest !== null) harvests.push(out.harvest)
    }
    if (m === $.model) return $
    let next = $.set(m)
    for (const left of harvests) next = next.emit(new Harvested({ left }))
    return next
  }
})

/** The bot uses only its own prediction, the visible picks and this round's prices. */
export function hare(m: Model): Fruit {
  const { phase, round } = Draft.view(m.turns)
  const pricesNow = prices[round - 1]!
  return phase === "Predict" ? fruit[(round + 1) % 3]! :
    fruit.filter(f => f !== m.picks.Fox && f !== m.guesses.Hare).sort((a, b) => pricesNow[b] - pricesNow[a])[0]!
}

/** Keys for the three cards, the harvest screen and a fresh draft. Taps go through the view's own buttons. */
export const Keys = Actions.actions("orchard", {
  apple: Actions.button([Actions.key("Digit1")]),
  pear: Actions.button([Actions.key("Digit2")]),
  plum: Actions.button([Actions.key("Digit3")]),
  next: Actions.button([Actions.key("Enter")]),
  restart: Actions.button([Actions.key("KeyR")])
})

/** Keep this fruit, raised by the card the player tapped. */
export class Pick extends Message.make("Pick", { input: { decision: Fruit } }) {}
/** Leave the harvest screen, or deal again when the draft is over. */
export class Next extends Message.make("Next") {}
/** Throw the draft away and deal a new one. */
export class Restart extends Message.make("Restart") {}

const shell = Schema.Struct({ dealt: Schema.Int, summary: Schema.Boolean })
export type Shell = typeof shell.Type

export const Table = Scene.local({
  name: "OrchardTable",
  model: shell,
  messages: [Pick, Next, Restart],
  input: Keys
})

/** Leaving the harvest screen deals a new draft once this one is over. */
const after = (seen: Shell, draft: Model | undefined): Shell =>
  draft !== undefined && Draft.view(draft.turns).finished
    ? { dealt: seen.dealt + 1, summary: false }
    : { ...seen, summary: false }

export const TableLogic = Table.logic({
  uses: [Scene.optional(Orchard)],
  init: () => ({ dealt: 0, summary: false }),
  // A new draft is a new session, so its key carries the count of the ones before it.
  children: ({ model }) => ({ draft: Session.local(OrchardLogic, { key: String(model.dealt) }) }),
  on: {
    // The harvest screen opens on the confirmed fact, so no round is summarized twice.
    OrchardDraft: { Harvested: $ => $.evolve({ summary: true }) }
  },
  update: {
    // The draft refuses a fruit that is taken or a turn that is not the Fox's; the shell only covers the cards.
    Pick: ($, { decision }) => $.model.summary ? $ : $.send(Orchard, new Choose({ decision })),
    Next: $ => $.set(after($.model, $.get(Orchard))),
    Restart: $ => $.set({ dealt: $.model.dealt + 1, summary: false })
  },
  press: {
    apple: $ => $.model.summary ? $ : $.send(Orchard, new Choose({ decision: "Apple" })),
    pear: $ => $.model.summary ? $ : $.send(Orchard, new Choose({ decision: "Pear" })),
    plum: $ => $.model.summary ? $ : $.send(Orchard, new Choose({ decision: "Plum" })),
    next: $ => $.model.summary ? $.set(after($.model, $.get(Orchard))) : $,
    restart: $ => $.set({ dealt: $.model.dealt + 1, summary: false })
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The screen. One HTML view of the local scene, which reads the draft it owns through `shares`. The cards are buttons
// that raise `Pick`, and the same three choices are keys on the scene, so a tap and a keypress take the same road.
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

export const TableView = Screen.scene(TableLogic).make({
  view: (h, seen) => {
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

    const draft = h.get(Orchard)
    if (draft === undefined) return h.main(h.header(h.h1("Orchard ", h.em("Draft"))))
    const { guesses, left, picks, scores, turns } = draft
    const { finished, phase, round } = Draft.view(turns)
    const { summary } = seen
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
        .on("click", new Pick({ decision: f }))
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
        h.button.attrs({ id: "reset" }).on("click", new Restart()).children("↻ Restart")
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
            .on("click", finished ? new Restart() : new Next())
            .children(finished ? "Play again" : "Next round →"),
          !summary && h.p.attrs({ id: "keys" }).children(
            "Tap a fruit or press ", h.kbd("1"), " ", h.kbd("2"), " ", h.kbd("3")
          )
        )
      )
    )
  }
})
