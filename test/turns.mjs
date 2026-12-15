import { strict as assert } from "node:assert"
import { Choose, Draft, Orchard, fruit, hare } from "../examples/turns.ts"
import { browserTest, checkReplay } from "./example-browser.mjs"

const win = "333123"
let s = Orchard.initial({})
const batches = []
let index = 0
while (!Draft.view(s.model.turns).finished) {
  const { pending, turn } = Draft.view(s.model.turns)
  const action = pending.includes("Fox") ?
    new Choose({ choice: { player: "Fox", decision: fruit[Number(win[index++]) - 1], turn } }) : hare(s.model)
  s = Orchard.step(s, { actions: [action] }).state
  batches.push([action])
}
assert.deepEqual(s.model.scores, { Fox: 13, Hare: 12 })
await browserTest("turns", async open => {
  const page = await open()
  await checkReplay(page, "turns", "Orchard", batches, 5)
  for (const key of "33 31 23") await page.keyboard.press(key === " " ? "Enter" : key)
  assert.equal(await page.innerText("#prompt"), "You win!")
  assert.equal(await page.innerText("#Fox"), "13")
  await page.keyboard.press("r")
  assert.equal(await page.innerText("#Fox"), "0")
  const phone = await open(320, true)
  for (const key of "33 12 23") await phone.tap(key === " " ? "#next" : "#" + fruit[Number(key) - 1])
  assert.equal(await phone.innerText("#prompt"), "A perfect tie!")
  await phone.tap("#next")
  assert.equal(await phone.textContent("#phase"), "Predict")
})
console.log("Orchard Draft passed Node to browser replay, keyboard, touch, win, tie and restart.")
