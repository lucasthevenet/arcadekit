/**
 * Moonbrew: a satchel, a recipe book and three orders to fill.
 *
 * The simulation owns the items and nothing else. Which order is selected, which stack is held and what the last
 * action was are this machine's business, so they live in the local scene around it, which learns how each attempt
 * ended from the events the shop confirms.
 */
import { Result, Schema } from "effect"
import { Event, Message, Scene, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Crafting, Inventory } from "arcadekit/inventory"

export const ingredients = ["Moonleaf", "Starcap", "Sunberry"] as const
const ingredient = Schema.Literals(ingredients)
export const Satchel = Inventory.define({
  name: "Satchel", slots: 8,
  items: {
    Moonleaf: { stack: 5 }, Starcap: { stack: 5 }, Sunberry: { stack: 5 },
    Rose: { stack: 2 }, Dew: { stack: 2 }, Dusk: { stack: 2 }
  }
})
export const Book = Crafting.define(Satchel, {
  Rose: { take: { Sunberry: 2, Moonleaf: 1 }, give: { Rose: 1 } },
  Dew: { take: { Moonleaf: 2, Starcap: 1 }, give: { Dew: 1 } },
  Dusk: { take: { Starcap: 1, Sunberry: 1 }, give: { Dusk: 1 } }
})
export type Potion = typeof Book.recipe.Type
export type Item = typeof Satchel.item.Type
export const orders = {
  Rose: { title: "Rose Elixir", batches: 1, coins: 15 },
  Dew: { title: "Crystal Dew", batches: 1, coins: 20 },
  Dusk: { title: "Dusk Tonic", batches: 2, coins: 40 }
} as const satisfies Record<Potion, { title: string; batches: number; coins: number }>
export const sequence = Object.keys(orders) as Potion[]
const stock = { bag: Satchel.schema, delivered: Satchel.schema }
const model = Schema.Struct(stock)
export type Model = typeof model.Type
const start = (): Model => ({
  bag: Satchel.initial({ Moonleaf: 2, Starcap: 1, Sunberry: 2 }), delivered: Satchel.initial()
})

export const complete = (m: Model, id: Potion) => Satchel.count(m.delivered, id) === orders[id].batches
export const ready = (m: Model, id: Potion) => Satchel.count(m.bag, id) === orders[id].batches
export const coins = (m: Model) => sequence.reduce((n, id) => n + (complete(m, id) ? orders[id].coins : 0), 0)

class Gathered extends Event.make("Gathered", { item: ingredient }) {}
class Moved extends Event.make("Moved") {}
class Returned extends Event.make("Returned") {}
class Brewed extends Event.make("Brewed", { recipe: Book.recipe }) {}
class Delivered extends Event.make("Delivered", { recipe: Book.recipe }) {}
class Blocked extends Event.make("Blocked", { reason: Satchel.failure }) {}
class AlreadyBrewed extends Event.make("AlreadyBrewed") {}
class KeepPotion extends Event.make("KeepPotion") {}

export class Gather extends Message.player("Gather", { input: { item: ingredient } }) {}
export class Move extends Message.player("Move", {
  input: { from: Satchel.slot, to: Satchel.slot, one: Schema.Boolean }
}) {}
export class ReturnItem extends Message.player("ReturnItem", { input: { slot: Satchel.slot } }) {}
export class Brew extends Message.player("Brew", { input: { recipe: Book.recipe } }) {}
export class Deliver extends Message.player("Deliver", { input: { recipe: Book.recipe } }) {}

const blocked = (reason: typeof Satchel.failure.Type) => new Blocked({ reason })

export const Moonbrew = Scene.simulation({
  name: "Moonbrew",
  model,
  messages: [Gather, Move, ReturnItem, Brew, Deliver],
  events: [Gathered, Moved, Returned, Brewed, Delivered, Blocked, AlreadyBrewed, KeepPotion],
  shares: ({ model }) => model,
  invariants: {
    "Each order is paid at most once": ({ model: m }) =>
      sequence.every(id => Satchel.count(m.bag, id) + Satchel.count(m.delivered, id) <= orders[id].batches)
  }
})
export const MoonbrewLogic = Moonbrew.logic({
  init: start,
  update: {
    Gather($, { item }) {
      const result = Satchel.add($.model.bag, { [item]: 1 })
      return Result.isFailure(result) ? $.emit(blocked(result.failure))
        : $.evolve({ bag: result.success }).emit(new Gathered({ item }))
    },
    Move($, { from, to, one }) {
      const result = Satchel.move($.model.bag, from, to, one ? 1 : undefined)
      return Result.isFailure(result) ? $.emit(blocked(result.failure))
        : $.evolve({ bag: result.success }).emit(new Moved())
    },
    ReturnItem($, { slot }) {
      const stack = $.model.bag.slots[slot]
      if (stack && Schema.is(Book.recipe)(stack.item)) return $.emit(new KeepPotion())
      const result = Satchel.discard($.model.bag, slot, 1)
      return Result.isFailure(result) ? $.emit(blocked(result.failure))
        : $.evolve({ bag: result.success }).emit(new Returned())
    },
    Brew($, { recipe }) {
      if (complete($.model, recipe) || ready($.model, recipe)) return $.emit(new AlreadyBrewed())
      const made = Book.craft($.model.bag, recipe, orders[recipe].batches)
      return Result.isFailure(made) ? $.emit(blocked(made.failure))
        : $.evolve({ bag: made.success }).emit(new Brewed({ recipe }))
    },
    Deliver($, { recipe }) {
      const sent = Satchel.transfer($.model.bag, $.model.delivered, { [recipe]: orders[recipe].batches })
      if (Result.isFailure(sent)) return $.emit(blocked(sent.failure))
      const { source: bag, target: delivered } = sent.success
      return $.set({ bag, delivered }).emit(new Delivered({ recipe }))
    }
  }
})

export function explain(problem: typeof Satchel.failure.Type) {
  const name = (item: Item) => Schema.is(Book.recipe)(item) ? orders[item].title : item
  switch (problem._tag) {
    case "EmptySlot": return "Select an item first."
    case "MissingItem": return `Gather ${problem.needed - problem.available} more ${problem.item}`
    case "OccupiedSlot": return "Split into an empty or matching slot."
    case "NoSpace": return `No room for ${name(problem.item)}. Free a slot first.`
    default: {
      const never: never = problem
      throw new Error(`Unknown failure ${JSON.stringify(never)}`)
    }
  }
}

export class Choose extends Message.make("Choose", { input: { recipe: Book.recipe } }) {}
export class Touch extends Message.make("Touch", { input: { slot: Satchel.slot } }) {}
export class Split extends Message.make("Split") {}
export class Return extends Message.make("Return") {}
export class Act extends Message.make("Act") {}
export class Pluck extends Message.make("Pluck", { input: { item: ingredient } }) {}
export class Again extends Message.make("Again") {}

const shell = Schema.Struct({
  run: Schema.Int,
  recipe: Book.recipe,
  selected: Schema.NullOr(Satchel.slot),
  split: Schema.Boolean,
  note: Schema.NullOr(Schema.String)
})
export type Shell = typeof shell.Type
const fresh: Shell = { run: 0, recipe: sequence[0]!, selected: null, split: false, note: null }

/** The workshop around the shop: what the apprentice has selected, and what the shop last said about it. */
export const Bench = Scene.local({
  name: "Bench", model: shell, messages: [Choose, Touch, Split, Return, Act, Pluck, Again]
})
export const BenchLogic = Bench.logic({
  uses: [Scene.optional(Moonbrew)],
  children: ({ model }) => ({ shop: Session.local(MoonbrewLogic, { key: String(model.run) }) }),
  init: () => fresh,
  // An attempt holds its selection until the shop says what became of it, so a refusal leaves the stack in hand.
  on: {
    Moonbrew: {
      Gathered: ($, { item }) => $.evolve({ selected: null, split: false, note: `Added 1 ${item} to your satchel.` }),
      Moved: $ => $.evolve({ selected: null, split: false, note: null }),
      Returned: $ => $.evolve({ selected: null, split: false, note: "Returned one ingredient to the garden." }),
      Brewed: ($, { recipe }) =>
        $.evolve({ selected: null, split: false, note: `${orders[recipe].title} is ready to deliver.` }),
      Delivered: ($, { recipe }) => {
        const shop = $.get(Moonbrew)
        return $.evolve({
          selected: null,
          split: false,
          note: `${orders[recipe].title} delivered! +${orders[recipe].coins} coins.`,
          recipe: (shop && sequence.find(id => !complete(shop, id))) ?? $.model.recipe
        })
      },
      Blocked: ($, { reason }) => $.evolve({ note: explain(reason) }),
      AlreadyBrewed: $ => $.evolve({ note: "You already brewed that order." }),
      KeepPotion: $ => $.evolve({ note: "Deliver potions from the order book." })
    }
  },
  update: {
    Choose: ($, { recipe }) => $.evolve({ recipe, note: null }),
    Touch: ($, { slot }) => {
      const held = $.model.selected
      if (held !== null && held !== slot) return $.send(Moonbrew, new Move({ from: held, to: slot, one: $.model.split }))
      const empty = $.get(Moonbrew)?.bag.slots[slot] == null
      return $.evolve({ selected: held === slot || empty ? null : slot, split: false, note: null })
    },
    Split: $ => $.evolve({ split: !$.model.split, note: null }),
    Return: $ => $.model.selected === null ? $ : $.send(Moonbrew, new ReturnItem({ slot: $.model.selected })),
    Pluck: ($, { item }) => $.send(Moonbrew, new Gather({ item })),
    Act: $ => {
      const shop = $.get(Moonbrew)
      const recipe = $.model.recipe
      if (shop === undefined) return $
      return ready(shop, recipe) ? $.send(Moonbrew, new Deliver({ recipe })) : $.send(Moonbrew, new Brew({ recipe }))
    },
    // Starting over is a new shop, with the same opening stock.
    Again: $ => $.set({ ...fresh, run: $.model.run + 1 })
  }
})

const empty: Model = { bag: Satchel.initial(), delivered: Satchel.initial() }
const isPotion = Schema.is(Book.recipe)
const reload = "M4 5V11H10M4 11A8 8 0 1 1 6 18"
const spark = "M12 1Q13 11 21 12Q13 13 12 23Q11 13 3 12Q11 11 12 1Z"

export const BenchView = Browser.scene(BenchLogic).make({
  view: (h, seen) => {
    /** One sprite the page defined once, drawn by reference. */
    const item = (name: string) =>
      h.svg.attrs({ class: "item", "aria-hidden": "true" }).children(h.use.attrs({ href: "#" + name }))
    const line = (d: string) =>
      h.svg.attrs({ class: "line", "aria-hidden": "true", viewBox: "0 0 24 24" }).children(h.path.attrs({ d }))
    const star = (x: number, y: number, r: number, color = "#ffe4a0") =>
      h.path.attrs({
        transform: `translate(${x} ${y}) scale(${r / 10})`,
        fill: color,
        d: "M0 -12 Q1 -1 9 0 Q1 1 0 12 Q-1 1 -9 0 Q-1 -1 0 -12"
      })

    const shop = h.get(Moonbrew) ?? empty
    const purse = coins(shop)
    const filled = sequence.filter(id => complete(shop, id)).length
    const finished = filled === sequence.length
    const name = (of: Item) => isPotion(of) ? orders[of].title : of
    const held = seen.selected === null ? null : shop.bag.slots[seen.selected] ?? null

    /** The cauldron: still art from the page, with the parts that move drawn here so the stylesheet can reach them. */
    const workshop = h.svg.attrs({ class: "workshop", viewBox: "0 0 700 318", "aria-hidden": "true" }).children(
      h.use.attrs({ href: "#workshop" }),
      h.g.attrs({ class: "aura", fill: "none", stroke: "var(--glow)", "stroke-linecap": "round" }).children(
        h.path.attrs({ d: "M337 186C274 132 422 119 349 62", "stroke-width": "17", opacity: ".16" }),
        h.path.attrs({
          d: "M369 183C327 153 428 126 395 89M307 180C260 145 327 129 306 96", opacity: ".35", "stroke-width": "6"
        })
      ),
      ...Array.from({ length: 15 }, (_, i) =>
        h.circle.attrs({
          class: "bubble", style: `animation-delay:-${(i * 0.79).toFixed(2)}s`,
          cx: String(289 + i * 47 % 128), cy: "185", r: String(i * 13 % 6 + 2),
          fill: "var(--liquid)", stroke: "var(--glow)", "stroke-width": "1.5"
        })),
      h.g.attrs({ class: "glints" }).children(
        star(285, 135, 11), star(396, 133, 9), star(354, 53, 12), star(310, 103, 6),
        star(430, 160, 6), star(105, 256, 7), star(584, 217, 7)
      )
    )

    const herb = (of: typeof ingredients[number]) =>
      h.button.key(of)
        .attrs({ id: "gather-" + of, "aria-label": "Gather " + of })
        .disabled(finished || Satchel.space(shop.bag, of) === 0)
        .on("click", new Pluck({ item: of }))
        .children(item(of), h.span(of), line("M5 12H19M12 5V19"))

    const order = (id: Potion) => {
      const done = complete(shop, id)
      const parts = ingredients.filter(of => Book.get(id).take[of]).map(of => {
        const needed = Book.get(id).take[of]! * orders[id].batches
        const owned = Satchel.count(shop.bag, of)
        const label = `${of} · ${owned} of ${needed}`
        return h.span.key(of)
          .attrs({ title: label, "aria-label": label, ...(owned < needed && { class: "short" }) })
          .children(item(of), h.text(`${Math.min(owned, needed)}/${needed}`))
      })
      return h.button.key(id)
        .attrs({ class: "order", id: "order-" + id, "aria-pressed": seen.recipe === id && !done ? "true" : "false" })
        .disabled(done)
        .on("click", new Choose({ recipe: id }))
        .children(
          item(id),
          h.span.attrs({ class: "info" }).children(
            h.strong(orders[id].title + (orders[id].batches > 1 ? " ×" + orders[id].batches : "")),
            h.span.attrs({ class: "requirements" }).children(
              done
                ? h.text("Delivered")
                : ready(shop, id)
                ? h.span.attrs({ class: "ready" }).children("Ready to deliver")
                : h.span(...parts)
            )
          ),
          h.span.attrs({ class: "price", ...(done && { hidden: "" }) }).children(item("coin"), h.text(String(orders[id].coins))),
          h.span.attrs({ class: "check", ...(!done && { hidden: "" }) }).children(line("M4 12L10 18 21 6"))
        )
    }

    const { title, batches, coins: price } = orders[seen.recipe]
    const deliver = ready(shop, seen.recipe)
    const preview = Book.craft(shop.bag, seen.recipe, batches)
    const reason = Result.isFailure(preview) ? preview.failure : undefined
    const full = reason !== undefined && (reason._tag === "NoSpace" ||
      (reason._tag === "MissingItem" && Satchel.space(shop.bag, reason.item) === 0))
    const action = finished ? "All orders filled"
      : deliver ? "Deliver for " + price + " coins"
      : reason ? full ? "Free a satchel slot" : explain(reason)
      : "Brew " + title + (batches > 1 ? " ×" + batches : "")

    const slot = (stack: typeof shop.bag.slots[number], at: number) => {
      const label = stack ? name(stack.item) + " ×" + stack.quantity : "Empty"
      return h.button.key(String(at))
        .attrs({
          class: "slot", id: "slot-" + at, title: label,
          "aria-label": "Slot " + (at + 1) + " · " + label,
          "aria-pressed": seen.selected === at ? "true" : "false"
        })
        .disabled(finished)
        .on("click", new Touch({ slot: at }))
        .children(
          ...stack ? [item(stack.item), h.span(String(stack.quantity))] : [line(spark)]
        )
    }

    return h.main(
      h.header(
        h.div.attrs({ class: "brand" }).children(
          h.svg.attrs({ viewBox: "0 0 56 56", "aria-hidden": "true" }).children(
            h.path.attrs({ d: "M33 3A25 25 0 1 0 53 37A21 21 0 0 1 33 3", fill: "#ffda92" }),
            h.path.attrs({
              fill: "#fff0bf",
              d: "M39 8Q40 19 49 20Q40 21 39 32Q38 21 29 20Q38 19 39 8M50 0L52 5 56 6 52 7 50 12 48 7 44 6 48 5Z"
            })
          ),
          h.h1("Moonbrew"),
          h.span.attrs({ class: "sub" }).children("Potion workshop")
        ),
        h.div.attrs({ class: "tools" }).children(
          h.span.attrs({ class: "balance", "aria-label": "Coins" })
            .children(item("coin"), h.span.attrs({ id: "coins" }).children(String(purse))),
          h.button.attrs({ id: "reset", "aria-label": "Restart", title: "Restart" })
            .on("click", new Again())
            .children(line(reload), h.span("Restart"))
        )
      ),
      h.div.attrs({ class: "play" }).children(
        h.section.attrs({ class: "bench", "aria-label": "Workshop" }).children(
          h.div.attrs({ id: "scene", "data-recipe": seen.recipe }).children(
            workshop,
            h.div.attrs({ id: "splash", ...(!finished && { hidden: "" }) }).children(
              h.div(
                item("coin"),
                h.h2("All orders filled!"),
                h.p(
                  h.text("You earned "),
                  h.strong.attrs({ id: "total" }).children(String(purse)),
                  h.text(" coins.")
                ),
                h.button.attrs({ id: "again" }).on("click", new Again()).children("Play again")
              )
            )
          ),
          h.div.attrs({ class: "gather" }).children(
            h.h2("Gather ingredients"),
            h.div.attrs({ class: "herbs" }).children(...ingredients.map(herb))
          )
        ),
        h.section.attrs({ class: "book" }).children(
          h.div.attrs({ class: "heading" }).children(
            h.h2("Order book"),
            h.span.attrs({ id: "progress" }).children(filled + " / " + sequence.length + " filled")
          ),
          h.div.attrs({ class: "orders" }).children(...sequence.map(order)),
          h.button.attrs({ id: "action", ...(deliver && { class: "deliver" }) })
            .disabled(finished || (!deliver && reason !== undefined))
            .on("click", new Act())
            .children(line(spark), h.span(action), line(spark))
        ),
        h.section.attrs({ class: "inventory", "aria-label": "Inventory" }).children(
          h.div.attrs({ class: "heading" }).children(
            h.h2("Satchel"),
            h.span.attrs({ id: "capacity" }).children(
              shop.bag.slots.filter(Boolean).length + " / " + shop.bag.slots.length + " slots"
            )
          ),
          h.div.attrs({ class: "slots" }).children(...shop.bag.slots.map(slot)),
          h.div.attrs({ class: "bottom" }).children(
            h.span.attrs({ id: "feedback", role: "status" }).children(
              seen.note ?? (finished ? "Every potion has been delivered."
                : held === null ? "Select a stack, then a slot to move it."
                : seen.split ? "Choose a slot for one " + name(held.item) + "."
                : name(held.item) + " selected. Choose a destination.")
            ),
            h.div.attrs({ class: "tools" }).children(
              h.button.attrs({ id: "split", "aria-pressed": seen.split ? "true" : "false" })
                .disabled(held === null || held.quantity < 2)
                .on("click", new Split())
                .children(line("M12 21V15M12 15L5 8V3M1 7L5 3 9 7M12 15L19 8V3M15 7L19 3 23 7"), h.text("Split one")),
              h.button.attrs({ id: "return" })
                .disabled(held === null || isPotion(held.item))
                .on("click", new Return())
                .children(line("M9 5L3 10 9 15M3 10H15A6 6 0 0 1 15 22H11"), h.text("Return one"))
            )
          )
        )
      )
    )
  }
})
