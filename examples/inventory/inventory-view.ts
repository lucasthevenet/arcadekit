import { Result, Schema } from "effect"
import { type Scene } from "arcadekit"
import {
  Book, Brew, coins, complete, Deliver, Gather, ingredients, Moonbrew, Move, orders, ready, Reset, ReturnItem,
  Satchel, sequence, type Item, type Potion
} from "./inventory.ts"

// One tick per turn. Selection, hints and the animated cauldron are local to the view.
let state = Moonbrew.initial({})
let recipe: Potion = sequence[0]!
let selected: number | undefined
let split = false
const button = (id: string) => document.getElementById(id) as HTMLButtonElement
const el = (id: string) => document.getElementById(id)!
const press = (b: HTMLButtonElement, value: boolean) => b.setAttribute("aria-pressed", String(value))
const itemIcon = (name: Item) => `<svg class="item" aria-hidden="true"><use href="#${name}"/></svg>`
const emptyIcon = button("slot-0").innerHTML
const isPotion = Schema.is(Book.recipe)
const controls = button("action")
const feedback = el("feedback")
const name = (item: Item) => isPotion(item) ? orders[item].title : item
function explain(problem: typeof Satchel.failure.Type) {
  switch (problem._tag) {
    case "EmptySlot": return "Select an item first."
    case "MissingItem": return `Gather ${problem.needed - problem.available} more ${problem.item}`
    case "OccupiedSlot": return "Split into an empty or matching slot."
    case "NoSpace": return `No room for ${name(problem.item)}. Free a slot first.`
  }
}

function render(note?: string) {
  const m = state.model
  const filled = sequence.filter(id => complete(m, id)).length
  const finished = filled === sequence.length
  el("progress").textContent = filled + " / " + sequence.length + " filled"
  el("coins").textContent = String(coins(m))
  el("total").textContent = String(coins(m))
  el("splash").hidden = !finished
  el("scene").dataset.recipe = recipe
  for (const id of sequence) {
    const order = button("order-" + id)
    const done = complete(m, id)
    press(order, recipe === id && !done)
    order.disabled = done
    order.querySelector<HTMLElement>(".price")!.hidden = done
    order.querySelector<HTMLElement>(".check")!.hidden = !done
    const requirements = order.querySelector<HTMLElement>(".requirements")!
    const parts = ingredients.filter(item => Book.get(id).take[item]).map(item => {
      const needed = Book.get(id).take[item]! * orders[id].batches
      const owned = Satchel.count(m.bag, item)
      const label = `${item} · ${owned} of ${needed}`
      return `<span title="${label}" aria-label="${label}" class="${owned < needed ? "short" : ""}">
        ${itemIcon(item)}${Math.min(owned, needed)}/${needed}</span>`
    })
    requirements.innerHTML = done ? "Delivered" : ready(m, id) ? '<span class="ready">Ready to deliver</span>' : parts.join("")
  }
  const { title, batches, coins: price } = orders[recipe]
  const deliver = ready(m, recipe)
  const preview = Book.craft(m.bag, recipe, batches)
  const reason = Result.isFailure(preview) ? preview.failure : undefined
  const full = reason && (reason._tag === "NoSpace" ||
    (reason._tag === "MissingItem" && Satchel.space(m.bag, reason.item) === 0))
  controls.disabled = finished || (!deliver && !!reason)
  controls.classList.toggle("deliver", deliver)
  controls.querySelector("span")!.textContent = finished ? "All orders filled" : deliver ? "Deliver for " + price + " coins" :
    reason ? full ? "Free a satchel slot" : explain(reason) :
    "Brew " + title + (batches > 1 ? " ×" + batches : "")
  for (const item of ingredients) button("gather-" + item).disabled = finished || !Satchel.space(m.bag, item)
  const slots = m.bag.slots
  el("capacity").textContent = slots.filter(Boolean).length + " / " + slots.length + " slots"
  slots.forEach((stack, i) => {
    const b = button("slot-" + i)
    const label = stack ? name(stack.item) + " ×" + stack.quantity : "Empty"
    b.title = label
    b.setAttribute("aria-label", "Slot " + (i + 1) + " · " + label)
    b.disabled = finished
    press(b, selected === i)
    b.innerHTML = stack ? itemIcon(stack.item) + "<span>" + stack.quantity + "</span>" : emptyIcon
  })
  const stack = selected === undefined ? null : slots[selected]
  button("split").disabled = !stack || stack.quantity < 2
  press(button("split"), split)
  button("return").disabled = !stack || isPotion(stack.item)
  feedback.textContent = note ?? (finished ? "Every potion has been delivered." : !stack ?
    "Select a stack, then a slot to move it." : split ? "Choose a slot for one " + name(stack.item) + "." :
    name(stack.item) + " selected. Choose a destination.")
}

function play(message: Scene.Intent<typeof Moonbrew.spec>) {
  const frame = Moonbrew.step(state, { messages: [message].map(Moonbrew.local) })
  state = frame.state
  const reason = frame.events.find(e =>
    e._tag === "Blocked" || e._tag === "AlreadyBrewed" || e._tag === "KeepPotion")
  if (reason) {
    render(reason._tag === "Blocked" ? explain(reason.reason) : reason._tag === "AlreadyBrewed" ?
      "You already brewed that order." : "Deliver potions from the order book.")
    return
  }
  selected = undefined
  split = false
  let note
  switch (message._tag) {
    case "Reset":
      recipe = sequence[0]!
      break
    case "Gather":
      note = "Added 1 " + message.item + " to your satchel."
      break
    case "Brew":
      note = orders[recipe].title + " is ready to deliver."
      break
    case "Deliver":
      note = orders[recipe].title + " delivered! +" + orders[recipe].coins + " coins."
      recipe = sequence.find(id => !complete(state.model, id)) ?? recipe
      break
    case "ReturnItem":
      note = "Returned one ingredient to the garden."
      break
  }
  render(note)
}

for (const item of ingredients) button("gather-" + item).onclick = () => play(new Gather({ item }))
for (const id of sequence) button("order-" + id).onclick = () => {
  recipe = id
  render()
}
state.model.bag.slots.forEach((_, i) => {
  button("slot-" + i).onclick = () => {
    if (selected !== undefined && selected !== i) return play(new Move({ from: selected, to: i, one: split }))
    selected = selected === i || !state.model.bag.slots[i] ? undefined : i
    split = false
    render()
  }
})
button("split").onclick = () => {
  split = !split
  render()
}
button("return").onclick = () => { if (selected !== undefined) play(new ReturnItem({ slot: selected })) }
button("again").onclick = button("reset").onclick = () => play(new Reset())
controls.onclick = () => play(ready(state.model, recipe) ? new Deliver({ recipe }) : new Brew({ recipe }))
render()
