import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Player, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Move, ReefRunnerLogic, Respec, Train } from "../examples/progression/progression.ts"
import { browserTest, checkSessionReplay } from "./example-browser.mjs"

const diver = Player.Id.make("0")
const read = game => game.state.nodes.find(node => node.path === "ReefRunner").model

/** A whole dive in Node, one message a tick: two respecs, every upgrade and the vault at the end. */
const record = Effect.gen(function*() {
  const game = yield* Session.run(Session.local(ReefRunnerLogic, { seats: 1 }), { record: true })
  const move = to => new Move({ to })
  const tank = new Train({ skill: "Tank" })
  const messages = [
    move(1), tank, new Train({ skill: "Fins" }), move(9), new Respec(), tank,
    ...[2, 9, 10, 9, 16].map(move), tank, ...[23, 22, 23, 24, 31, 32, 33, 34, 33].map(move)
  ]
  const refusals = [], levels = [], unlocks = []
  let seen = 0
  for (const message of messages) {
    game.send(diver, "ReefRunner", message)
    yield* game.tick()
    for (const fact of game.heard.slice(seen)) {
      if (["NeedFins", "Locked", "Finished", "Unreachable", "OutOfAir", "Blocked"].includes(fact.tag)) {
        refusals.push(fact.body?.reason?._tag ?? fact.tag)
      }
      if (fact.tag === "LeveledUp") levels.push(fact.body.level)
      if (fact.tag === "Unlocked") unlocks.push(fact.body.reward)
    }
    seen = game.heard.length
  }
  assert.deepEqual(refusals, ["InsufficientPoints", "NeedFins", "Finished"])
  assert.deepEqual(levels, [2, 3, 4, 5])
  assert.deepEqual(unlocks, ["Vault"])
  assert.equal(read(game).position, 34)
  return Replay.encode(game.recording())
})

browserTest("progression", async open => {
  /** The page answers a press a tick or two later, so every reading is waited for, never sampled. */
  const says = (at, id, value) =>
    at.waitForFunction(
      ([id, value]) => document.getElementById(id)?.textContent?.trim() === value,
      [id, value],
      { polling: 60 }
    )

  const page = await open(1180)
  await page.locator("#cell-1:enabled").waitFor()
  await checkSessionReplay(page, "progression", "ReefRunnerLogic", record, 5)

 /** Each key is one turn, so the submarine has to arrive before the next one is sent. */
  const key = k => page.keyboard.press(k)
  const swim = async (k, cell) => {
    await key(k)
    await page.locator("#cell-" + cell + '[aria-label^="Submarine"]').waitFor()
  }
  assert.ok(await page.locator("#Fins").isDisabled())
  await swim("ArrowRight", 1)
  await says(page, "xp", "10 / 80 XP")
  await page.locator("#cell-9[disabled]").waitFor()
  await key("c")
  await page.locator("#notice", { hasText: "Upgrade Fins" }).waitFor()
  await key("1")
  await page.locator("#cell-9:enabled").waitFor()
  await swim("c", 9)
  await swim("ArrowDown", 16)
  await says(page, "level", "Level 3")
  await says(page, "points", "1 point")
  await key("3")
  await says(page, "points", "0 points")
  for (const [k, cell] of [["ArrowDown", 23], ["ArrowRight", 24], ["e", 18], ["ArrowRight", 19], ["c", 27]]) {
    await swim(k, cell)
  }
  await key("ArrowDown")
  await page.locator("#victory:visible").waitFor()
  await says(page, "score", "9 moves · 3 air left")
  await key("r")
  await says(page, "xp", "0 / 80 XP")
  await page.locator("#victory").waitFor({ state: "hidden" })
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")))
  await page.locator("#cell-1").waitFor({ state: "detached" })
  await page.close()

  const phone = await open(390, true)
  await phone.locator("#cell-1:enabled").waitFor()
  const tap = id => phone.locator("#" + (typeof id === "number" ? "cell-" + id : id)).tap()
  await tap(1)
  await tap("Tank")
  await says(phone, "air", "15 / 16")
  await tap("respec")
  await says(phone, "air", "11 / 12")
  // Every tap is a turn too, and the air gauge is what says the last one has landed.
  await tap("Tank")
  await says(phone, "air", "15 / 16")
  for (const [id, left] of [[2, 14], [9, 13], [10, 12], [9, 11], [16, 10]]) {
    await tap(id)
    await says(phone, "air", left + " / 16")
  }
  await says(phone, "level", "Level 4")
  await says(phone, "points", "2 points")
  await says(phone, "MagnetCost", "Needs Fins")
  for (const width of [320, 390, 520, 620, 800, 801, 1000, 1001, 1180]) {
    await phone.setViewportSize({ width, height: 844 })
    assert.ok(
      await phone.evaluate(() => {
        const sub = document.getElementById("diver").getBoundingClientRect()
        const here = document.querySelector(".here").getBoundingClientRect()
        return document.body.scrollWidth <= innerWidth &&
          Math.abs(sub.x + sub.width / 2 - here.x - here.width / 2) < 1 &&
          Math.abs(sub.y + sub.height / 2 - here.y - here.height / 2) < 1 &&
          [...document.querySelectorAll(".skill")].every(b => b.scrollWidth <= b.clientWidth)
      }),
      "Layout at " + width
    )
  }
  await phone.setViewportSize({ width: 320, height: 710 })
  await tap("Tank")
  await phone.locator("#Tank[disabled]").waitFor()
  for (const [to, left] of [[23, 13], [22, 12], [23, 11], [24, 10], [31, 9], [32, 8], [33, 7], [34, 6]]) {
    await tap(to)
    await says(phone, "air", left + " / 20")
  }
  await says(phone, "score", "14 moves · 6 air left")
  await tap("again")
  await says(phone, "air", "12 / 12")
  await says(phone, "points", "0 points")
})
