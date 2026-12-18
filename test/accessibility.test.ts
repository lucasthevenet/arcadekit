import { test } from "vitest"
import assert from "node:assert/strict"
import { Captions, Haptics, Locale } from "arcadekit/accessibility"
import { words, play, melody } from "../examples/accessibility/accessibility.ts"

test("regional and missing-key fallbacks, plural forms and number formatting", () => {
  const french = Locale.define("en", { birds: "{n} birds", stop: "Stop" }, { fr: { birds: "{n} oiseaux" } })("fr-CA")
  assert.equal(french.text("stop"), "Stop")
  assert.equal(french.text("birds", { n: 2 }), "2 oiseaux")
  assert.equal(words("ar-EG").dir, "rtl")
  assert.equal(words("ar").plural(2, { two: "pair", other: "many" }), "pair")
  assert.equal(words("zz").locale, "en")
  assert.equal(words("en").text("score", { n: 1234 }), "1,234 / 3")
  assert.equal(Locale.direction("az-Arab"), "rtl")
  assert.throws(() => Locale.define("en", { a: "{one}" }, { de: { a: "{two}" } }), /Invalid translation/)
})
test("overlapping captions support seeking and half-open timing", () => {
  const t = Captions.track([{ text: "second", start: 4, end: 6 }, { text: "first", start: 1, end: 5 }])
  assert.deepEqual(t.at(6), [])
  assert.deepEqual(t.at(4).map(c => c.text), ["first", "second"])
  assert.equal(t.at(5).length, 1)
  assert.throws(() => Captions.track([{ text: "bad", start: 2, end: 2 }]))
})
test("vibration requires opt-in and failures are nonfatal", async () => {
  const requests: number[] = []
  const opts = { duration: 20, vibrate: (n: number) => { requests.push(n); return true } }
  assert.equal(await Haptics.pulse({ ...opts, enabled: false }), false)
  const promise = Haptics.pulse({ ...opts, enabled: true })
  assert.deepEqual(requests, [20])
  assert.ok(await promise)
  assert.equal(await Haptics.pulse({ enabled: true, duration: 20, vibrate: () => { throw Error() } }), false)
  await assert.rejects(Haptics.pulse({ enabled: true, duration: NaN }), RangeError)
})
test("melody can be completed without sound", () => {
  assert.equal(melody.reduce<number>(play, 0), 3)
  assert.equal(play(2, "high"), 0)
})
