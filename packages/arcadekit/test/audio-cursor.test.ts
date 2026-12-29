/** Where a clip was a moment ago, which is what the player still hears. */
import { describe, expect, it } from "vitest"
import { Cursor } from "../src/internal/audio/cursor.js"

const near = (all: readonly number[]) => all.map(it => expect.closeTo(it, 9))

describe("the cursor of a clip", () => {
  it("knows where it was before the last start, rate, hold and place", () => {
    const cursor = new Cursor()
    cursor.go(1)
    cursor.turn(2, 2)
    cursor.hold(2.5)
    cursor.put(10, 2.75)
    cursor.go(3)
    expect([0.5, 1, 1.5, 2, 2.25, 2.5, 2.7, 2.75, 3, 3.25].map(time => cursor.at(time))).toEqual(near([0, 0, 0.5, 1, 1.5, 2, 2, 10, 10, 10.5]))
  })

  it("forgets what was said of a later time when something comes before that", () => {
    const cursor = new Cursor()
    cursor.go(1)
    cursor.turn(2, 2.03)
    cursor.hold(2)
    expect([1.5, 2, 3].map(time => cursor.at(time))).toEqual(near([0.5, 1, 1]))
  })

  it("remembers two seconds, however often its rate changes", () => {
    const cursor = new Cursor()
    cursor.go(0)
    // Ten seconds at 1 and 3 in turn, so 2 on average.
    for (let tick = 0; tick < 600; tick++) cursor.turn(1 + tick % 2 * 2, tick / 60)
    expect([8, 9, 10].map(time => cursor.at(time))).toEqual(near([16, 18, 20]))
    expect(cursor["pieces"].length).toBeLessThan(125)
  })

  it("does not grow while the clock of the device stands still", () => {
    const cursor = new Cursor()
    cursor.go(1)
    for (let tick = 0; tick < 600; tick++) cursor.turn(1 + tick % 2, 1)
    expect(cursor["pieces"].length).toBeLessThan(5)
    expect(cursor.at(2)).toBe(2)
  })
})
