/**
 * Moonbrew: a satchel, a recipe book and three orders to fill.
 *
 * The game owns the items and nothing else. Which order is selected, which stack is held and what the last action was
 * are this machine's business, so a node of the page keeps them, and learns from what the shop announces how each
 * attempt ended.
 */
import { Effect, Option, Result, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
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
const isPotion = Schema.is(Book.recipe)
export const orders = {
  Rose: { title: "Rose Elixir", batches: 1, coins: 15 },
  Dew: { title: "Crystal Dew", batches: 1, coins: 20 },
  Dusk: { title: "Dusk Tonic", batches: 2, coins: 40 }
} as const satisfies Record<Potion, { title: string; batches: number; coins: number }>
export const sequence = Object.keys(orders) as Potion[]
/** What the shop holds, and what it has handed over. */
export interface Stock {
  readonly bag: typeof Satchel.schema.Type
  readonly delivered: typeof Satchel.schema.Type
}

export const complete = (m: Stock, id: Potion) => Satchel.count(m.delivered, id) === orders[id].batches
export const ready = (m: Stock, id: Potion) => Satchel.count(m.bag, id) === orders[id].batches
export const coins = (m: Stock) => sequence.reduce((n, id) => n + (complete(m, id) ? orders[id].coins : 0), 0)

class Gathered extends Message.make("Gathered", { item: ingredient }) {}
class Moved extends Message.make("Moved") {}
class Returned extends Message.make("Returned") {}
class Brewed extends Message.make("Brewed", { recipe: Book.recipe }) {}
class Delivered extends Message.make("Delivered", { recipe: Book.recipe }) {}
class Blocked extends Message.make("Blocked", { reason: Satchel.failure }) {}
class AlreadyBrewed extends Message.make("AlreadyBrewed") {}
class KeepPotion extends Message.make("KeepPotion") {}

/** What the apprentice does in the shop. */
export const Shop = Input.actions("Shop", {
  Gather: Input.choice({ item: ingredient }),
  Move: Input.choice({ from: Satchel.slot, to: Satchel.slot, one: Schema.Boolean }),
  Return: Input.choice({ slot: Satchel.slot }),
  Brew: Input.choice({ recipe: Book.recipe }),
  Deliver: Input.choice({ recipe: Book.recipe })
})

export class Moonbrew extends Node.Service<Moonbrew>()("Moonbrew", {
  make: Effect.fnUntraced(function*() {
    const bag = yield* Node.state(Satchel.initial({ Moonleaf: 2, Starcap: 1, Sunberry: 2 }))
    const delivered = yield* Node.state(Satchel.initial())
    const stock = Effect.all({ bag: bag.get, delivered: delivered.get })
    /** Take the new bag, or say why there is none. */
    const settle = Effect.fnUntraced(function*<R>(
      result: Result.Result<Stock["bag"], typeof Satchel.failure.Type>, done: Effect.Effect<void, never, R>
    ) {
      if (Result.isFailure(result)) return yield* Node.announce(new Blocked({ reason: result.failure }))
      yield* bag.set(result.success)
      yield* done
    })

    yield* Node.connect(Player.anyone.pressed(Shop.Gather), ({ data: { item } }) =>
      Effect.flatMap(bag.get, now => settle(Satchel.add(now, { [item]: 1 }), Node.announce(new Gathered({ item })))))
    yield* Node.connect(Player.anyone.pressed(Shop.Move), ({ data: { from, to, one } }) =>
      Effect.flatMap(bag.get, now => settle(Satchel.move(now, from, to, one ? 1 : undefined), Node.announce(new Moved()))))
    yield* Node.connect(Player.anyone.pressed(Shop.Return), Effect.fnUntraced(function*({ data: { slot } }) {
      const now = yield* bag.get, stack = now.slots[slot]
      if (stack && isPotion(stack.item)) return yield* Node.announce(new KeepPotion())
      yield* settle(Satchel.discard(now, slot, 1), Node.announce(new Returned()))
    }))
    yield* Node.connect(Player.anyone.pressed(Shop.Brew), Effect.fnUntraced(function*({ data: { recipe } }) {
      const now = yield* stock
      if (complete(now, recipe) || ready(now, recipe)) return yield* Node.announce(new AlreadyBrewed())
      yield* settle(Book.craft(now.bag, recipe, orders[recipe].batches), Node.announce(new Brewed({ recipe })))
    }))
    yield* Node.connect(Player.anyone.pressed(Shop.Deliver), Effect.fnUntraced(function*({ data: { recipe } }) {
      const now = yield* stock
      const sent = Satchel.transfer(now.bag, now.delivered, { [recipe]: orders[recipe].batches })
      if (Result.isFailure(sent)) return yield* Node.announce(new Blocked({ reason: sent.failure }))
      yield* bag.set(sent.success.source)
      yield* delivered.set(sent.success.target)
      yield* Node.announce(new Delivered({ recipe }))
    }))
    return { stock }
  })
}) {}

export const MoonbrewGame = Node.simulation(Moonbrew, {
  input: [Shop], emits: [Gathered, Moved, Returned, Brewed, Delivered, Blocked, AlreadyBrewed, KeepPotion]
})

export function explain(problem: typeof Satchel.failure.Type) {
  const name = (item: Item) => isPotion(item) ? orders[item].title : item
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

/** What the apprentice does at the bench, which the bench turns into what the shop is asked for. */
export const Hands = Input.actions("Hands", {
  Choose: Input.choice({ recipe: Book.recipe }),
  Touch: Input.choice({ slot: Satchel.slot }),
  Split: Input.button(),
  Return: Input.button(),
  Act: Input.button(),
  Again: Input.button()
})

/** One shift at the bench: the shop, what the apprentice has selected, and what the shop last said about it. */
export class Bench extends Node.Service<Bench>()("Bench", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Shop", Session.local(MoonbrewGame))
    const recipe = yield* Node.state<Potion>(sequence[0]!)
    const selected = yield* Node.state<number | null>(null)
    const split = yield* Node.state(false)
    const note = yield* Node.state<string | null>(null)
    const hands = Effect.all({ recipe: recipe.get, selected: selected.get, split: split.get, note: note.get })
    /** Empty the hands. An attempt holds its selection until the shop agrees, so a refusal leaves the stack in hand. */
    const done = (text: string | null) => Effect.all([selected.set(null), split.set(false), note.set(text)])

    yield* Node.connect(Seat.anyone.pressed(Hands.Choose), ({ data }) => Effect.andThen(recipe.set(data.recipe), note.set(null)))
    yield* Node.connect(Seat.anyone.pressed(Hands.Touch), Effect.fnUntraced(function*({ data: { slot } }) {
      const held = yield* selected.get
      if (held !== null && held !== slot) {
        return yield* Seat.of(Seat.first).press(Shop.Move({ from: held, to: slot, one: yield* split.get }))
      }
      const stack = Option.getOrNull(yield* match.read(shop => Effect.map(shop.stock, ({ bag }) => bag.slots[slot] ?? null)))
      yield* done(null)
      if (held === null && stack !== null) yield* selected.set(slot)
    }))
    yield* Node.connect(Seat.anyone.pressed(Hands.Split), () => Effect.andThen(split.update(on => !on), note.set(null)))
    yield* Node.connect(Seat.anyone.pressed(Hands.Return), Effect.fnUntraced(function*() {
      const slot = yield* selected.get
      if (slot !== null) yield* Seat.of(Seat.first).press(Shop.Return({ slot }))
    }))
    yield* Node.connect(Seat.anyone.pressed(Hands.Act), Effect.fnUntraced(function*() {
      const id = yield* recipe.get, stock = yield* match.read(shop => shop.stock)
      const brewed = Option.exists(stock, now => ready(now, id))
      yield* Seat.of(Seat.first).press(brewed ? Shop.Deliver({ recipe: id }) : Shop.Brew({ recipe: id }))
    }))

    yield* Node.connect(match.heard(Gathered), ({ item }) => done(`Added 1 ${item} to your satchel.`))
    yield* Node.connect(match.heard(Moved), () => done(null))
    yield* Node.connect(match.heard(Returned), () => done("Returned one ingredient to the garden."))
    yield* Node.connect(match.heard(Brewed), brewed => done(`${orders[brewed.recipe].title} is ready to deliver.`))
    yield* Node.connect(match.heard(Delivered), Effect.fnUntraced(function*({ recipe: sent }) {
      yield* done(`${orders[sent].title} delivered! +${orders[sent].coins} coins.`)
      const stock = Option.getOrThrow(yield* match.read(shop => shop.stock))
      const next = sequence.find(id => !complete(stock, id))
      if (next) yield* recipe.set(next)
    }))
    yield* Node.connect(match.heard(Blocked), ({ reason }) => note.set(explain(reason)))
    yield* Node.connect(match.heard(AlreadyBrewed), () => note.set("You already brewed that order."))
    yield* Node.connect(match.heard(KeepPotion), () => note.set("Deliver potions from the order book."))
    return { match, hands }
  })
}) {}

/** Starting over is a new shift, in a new shop with the same opening stock. */
export class Workshop extends Node.Service<Workshop>()("Workshop", {
  make: Effect.fnUntraced(function*() {
    const shifts = yield* Node.group("Shifts", Bench)
    yield* shifts.spawn()
    yield* Node.connect(Seat.anyone.pressed(Hands.Again), () => Effect.andThen(shifts.free(), shifts.spawn()))
  })
}) {}

const empty: Stock = { bag: Satchel.initial(), delivered: Satchel.initial() }
const reload = "M4 5V11H10M4 11A8 8 0 1 1 6 18"
const spark = "M12 1Q13 11 21 12Q13 13 12 23Q11 13 3 12Q11 11 12 1Z"

export const BenchView = Browser.node(Bench, Effect.fnUntraced(function*(h, { match, hands }) {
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

  const seen = yield* hands
  const shop = Option.getOrElse(yield* match.predicted(shop => shop.stock), () => empty)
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
      .on("click", Shop.Gather({ item: of }))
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
      .on("click", Hands.Choose({ recipe: id }))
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
      .on("click", Hands.Touch({ slot: at }))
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
          .on("click", Hands.Again)
          .children(line(reload), h.span("Restart"))
      )
    ),
    h.div.attrs({ class: "play" }).children(
      h.section.attrs({ class: "bench", "aria-label": "Workshop" }).children(
        h.div.attrs({ id: "stage", "data-recipe": seen.recipe }).children(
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
              h.button.attrs({ id: "again" }).on("click", Hands.Again).children("Play again")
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
          .on("click", Hands.Act)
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
              .on("click", Hands.Split)
              .children(line("M12 21V15M12 15L5 8V3M1 7L5 3 9 7M12 15L19 8V3M15 7L19 3 23 7"), h.text("Split one")),
            h.button.attrs({ id: "return" })
              .disabled(held === null || isPotion(held.item))
              .on("click", Hands.Return)
              .children(line("M9 5L3 10 9 15M3 10H15A6 6 0 0 1 15 22H11"), h.text("Return one"))
          )
        )
      )
    )
  )
}))

export const WorkshopView = Browser.node(Workshop, h => h.div(...h.nodes(BenchView)))
