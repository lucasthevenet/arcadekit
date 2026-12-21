import { Browser } from "../../api/index.ts"
import { Closed, Inventory, Item, Used } from "./contract.ts"

const items = Item.literals

export const InventoryLogic = Inventory.logic({
  init: () => ({ index: 0 }),
  press: {
    up: $ => $.evolve({ index: i => (i + items.length - 1) % items.length }),
    down: $ => $.evolve({ index: i => (i + 1) % items.length }),
    confirm: $ => $.emit(new Used({ item: items[$.model.index] ?? "Anchor" })),
    back: $ => $.emit(new Closed())
  }
})

export const InventoryView = Browser.scene(InventoryLogic).make({
  view: (h, model) => h.ul(...items.map((item, i) => h.li.key(item).children(i === model.index ? `▸ ${item}` : item)))
})
