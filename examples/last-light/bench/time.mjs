// Usage: GPU=real node bench/time.mjs [width] [height] [seconds] [query]
// Rides past several places of a course and prints how long the graphics card worked on each pass, in milliseconds.
import { open } from "./open.mjs"

const [width = "1920", height = "1080", seconds = "3", query = ""] = process.argv.slice(2)
const places = [90, 260, 420, 600, 780, 960]
const moment = s => {
  const cars = [{ id: 1, s: s + 60, u: -1.88, v: 14, direction: -1, paint: 1, brake: 0 }]
  return `s=${s}&v=24&gap=8&time=1&warm=2&cars=${encodeURIComponent(JSON.stringify(cars))}&${query}`
}

await open(moment(places[0]), [Number(width), Number(height)], async page => {
  console.log(await page.evaluate(async () => (await navigator.gpu.requestAdapter()).info.description), `${width}x${height}`)
  const columns = []
  for (const s of places) {
    columns.push(await page.evaluate(([at, long]) => window.bench.time(at, long), [moment(s), Number(seconds)]))
  }
  const names = [...new Set(columns.flatMap(column => Object.keys(column)))]
  console.log(["metre".padEnd(28), ...places.map(s => String(s).padStart(10))].join(""))
  for (const name of names) {
    console.log([name.padEnd(28), ...columns.map(column => (column[name] ?? 0).toFixed(3).padStart(10))].join(""))
  }
})
