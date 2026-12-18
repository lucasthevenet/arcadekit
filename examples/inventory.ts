import { Result, Schema } from "effect"
import { Action, Event, Rejection, Scene, Tick } from "arcadekit"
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
const initial = (): Model => ({
  bag: Satchel.initial({ Moonleaf: 2, Starcap: 1, Sunberry: 2 }), delivered: Satchel.initial()
})

export const complete = (m: Model, id: Potion) => Satchel.count(m.delivered, id) === orders[id].batches
export const ready = (m: Model, id: Potion) => Satchel.count(m.bag, id) === orders[id].batches
export const coins = (m: Model) => sequence.reduce((n, id) => n + (complete(m, id) ? orders[id].coins : 0), 0)

class BagChanged extends Event.make("BagChanged", { bag: Satchel.schema }) {}
class Brewed extends Event.make("Brewed", { recipe: Book.recipe, bag: Satchel.schema }) {}
class Delivered extends Event.make("Delivered", { recipe: Book.recipe, ...stock }) {}
class Restarted extends Event.make("Restarted") {}
class Blocked extends Rejection.make("Blocked", { reason: Satchel.failure }) {}
class AlreadyBrewed extends Rejection.make("AlreadyBrewed") {}
class KeepPotion extends Rejection.make("KeepPotion") {}

export class Gather extends Action.make("Gather", {
  input: { item: ingredient }, events: [BagChanged], rejects: [Blocked]
}) {}
export class Move extends Action.make("Move", {
  input: { from: Satchel.slot, to: Satchel.slot, one: Schema.Boolean }, events: [BagChanged], rejects: [Blocked]
}) {}
export class ReturnItem extends Action.make("ReturnItem", {
  input: { slot: Satchel.slot }, events: [BagChanged], rejects: [Blocked, KeepPotion]
}) {}
export class Brew extends Action.player("Brew", {
  input: { recipe: Book.recipe }, events: [Brewed], rejects: [Blocked, AlreadyBrewed]
}) {}
export class Deliver extends Action.make("Deliver", {
  input: { recipe: Book.recipe }, events: [Delivered], rejects: [Blocked]
}) {}
export class Reset extends Action.make("Reset", { events: [Restarted] }) {}

const blocked = (reason: typeof Satchel.failure.Type) => new Blocked({ reason })

export const Moonbrew = Scene.define({
  name: "Moonbrew", clock: Tick.fixed(30), model, actions: [Gather, Move, ReturnItem, Brew, Deliver, Reset]
}).logic({
  init: initial,
  update: {
    Gather($, { item }) {
      const result = Satchel.add($.model.bag, { [item]: 1 })
      return Result.isFailure(result) ? $.reject(blocked(result.failure))
        : $.evolve({ bag: result.success }).emit(new BagChanged({ bag: result.success }))
    },
    Move($, { from, to, one }) {
      const result = Satchel.move($.model.bag, from, to, one ? 1 : undefined)
      return Result.isFailure(result) ? $.reject(blocked(result.failure))
        : $.evolve({ bag: result.success }).emit(new BagChanged({ bag: result.success }))
    },
    ReturnItem($, { slot }) {
      const stack = $.model.bag.slots[slot]
      if (stack && Schema.is(Book.recipe)(stack.item)) return $.reject(new KeepPotion())
      const result = Satchel.discard($.model.bag, slot, 1)
      return Result.isFailure(result) ? $.reject(blocked(result.failure))
        : $.evolve({ bag: result.success }).emit(new BagChanged({ bag: result.success }))
    },
    Brew($, { recipe }) {
      if (complete($.model, recipe) || ready($.model, recipe)) return $.reject(new AlreadyBrewed())
      const made = Book.craft($.model.bag, recipe, orders[recipe].batches)
      return Result.isFailure(made) ? $.reject(blocked(made.failure))
        : $.evolve({ bag: made.success }).emit(new Brewed({ recipe, bag: made.success }))
    },
    Deliver($, { recipe }) {
      const sent = Satchel.transfer($.model.bag, $.model.delivered, { [recipe]: orders[recipe].batches })
      if (Result.isFailure(sent)) return $.reject(blocked(sent.failure))
      const { source: bag, target: delivered } = sent.success
      return $.set({ bag, delivered }).emit(new Delivered({ recipe, bag, delivered }))
    },
    Reset: $ => $.set(initial()).emit(new Restarted())
  },
  invariants: {
    "Each order is paid at most once": m => sequence.every(id =>
      Satchel.count(m.bag, id) + Satchel.count(m.delivered, id) <= orders[id].batches)
  }
})
