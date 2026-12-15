import { Crafting, Inventory } from "arcadekit/inventory"

export const Pack = Inventory.define({
  name: "Pack", slots: 3,
  items: { Clay: { stack: 4 }, Cup: { stack: 2 }, Mold: { stack: 1 } }
})
export const Pottery = Crafting.define(Pack, {
  Fire: { take: { Clay: 2 }, keep: { Mold: 1 }, give: { Cup: 1 } }
})
