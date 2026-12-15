import { Result, Schema } from "effect"
import { Component } from "arcadekit/ecs"
import { Crafting, Inventory } from "arcadekit/inventory"

const items = { Clay: { stack: 6 }, Cup: { stack: 2 }, Mold: { stack: 1 } }
const Pack = Inventory.define({ name: "Pack", slots: 4, items })
const Cart = Inventory.define({ name: "Cart", slots: 6, items })
const Pottery = Crafting.define(Pack, { fire: { take: { Clay: 2 }, keep: { Mold: 1 }, give: { Cup: 1 } } })
const recipe: typeof Pottery.recipe.Type = "fire"
const state: typeof Pack.schema.Type = Pack.initial({ Clay: 4, Mold: 1 })
const crafted = Pottery.craft(state, recipe, 2)
if (Result.isSuccess(crafted)) {
  Pack.transfer(crafted.success, state, { Cup: 1 })
} else if (crafted.failure._tag === "MissingItem") {
  const item: "Clay" | "Mold" | "Cup" = crafted.failure.item
  void item
}
Component.value("Backpack", Pack.schema)
Schema.Struct({ item: Pack.item, slot: Pack.slot, reason: Pack.failure })
// @ts-expect-error a different container layout cannot be used
Pack.move(Cart.initial(), 0, 1)
// @ts-expect-error recipes only accept declared ingredients
Crafting.define(Pack, { fire: { take: { Clay: 2, Wood: 2 }, give: { Cup: 1 } } })
// @ts-expect-error products are checked too
Crafting.define(Pack, { fire: { take: { Clay: 2 }, give: { Plate: 1 } } })
// @ts-expect-error items are a literal union
Pack.count(state, "Brick")
// @ts-expect-error no such recipe
Pottery.craft(state, "fire2")
// @ts-expect-error no such item
Pack.transfer(state, state, { Brick: 1 })
// @ts-expect-error no unregistered initial items
Pack.initial({ Clay: 1, Oak: 3 })
// @ts-expect-error state has immutable slots
state.slots[0] = null
// @ts-expect-error recipes are immutable
Pottery.get("fire").take.Clay = 4
