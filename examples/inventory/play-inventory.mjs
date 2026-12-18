import { mkdir, readFile, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { ingredients, orders, sequence, Satchel } from "./inventory.ts"
import { sprites, workshop } from "./moonbrew-art.mjs"

const [bundle, css] = await Promise.all([
  build({ entryPoints: ["examples/inventory/inventory-view.ts"], bundle: true, minify: true, write: false }),
  readFile(new URL("./moonbrew.css", import.meta.url), "utf8")
])
const item = name => `<svg class="item" aria-hidden="true"><use href="#${name}"/></svg>`
const line = path => `<svg class="line" aria-hidden="true" viewBox="0 0 24 24"><path d="${path}"/></svg>`
const star = line("M12 1Q13 11 21 12Q13 13 12 23Q11 13 3 12Q11 11 12 1Z")
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Moonbrew · Arcadekit</title>
<style>${css}</style>
${sprites}
<main>
  <header>
    <div class="brand">
      <svg viewBox="0 0 56 56" aria-hidden="true"><path d="M33 3A25 25 0 1 0 53 37A21 21 0 0 1 33 3" fill="#ffda92"/>
        <path d="M39 8Q40 19 49 20Q40 21 39 32Q38 21 29 20Q38 19 39 8M50 0L52 5 56 6 52 7 50 12 48 7 44 6 48 5Z" fill="#fff0bf"/></svg>
      <h1>Moonbrew</h1><span class="sub">Potion workshop</span>
    </div>
    <div class="tools">
      <span class="balance" aria-label="Coins">${item("coin")}<span id="coins">0</span></span>
      <button id="reset" aria-label="Restart" title="Restart">${line("M4 5V11H10M4 11A8 8 0 1 1 6 18")}<span>Restart</span></button>
    </div>
  </header>
  <div class="play">
    <section class="bench" aria-label="Workshop">
      <div id="scene" data-recipe="Rose">
        ${workshop}
        <div id="splash" hidden><div>${item("coin")}<h2>All orders filled!</h2><p>You earned <strong id="total"></strong> coins.</p>
          <button id="again">Play again</button></div></div>
      </div>
      <div class="gather">
        <h2>Gather ingredients</h2>
        <div class="herbs">${ingredients.map(name => `<button id="gather-${name}" aria-label="Gather ${name}">
          ${item(name)}<span>${name}</span>${line("M5 12H19M12 5V19")}</button>`).join("")}
        </div>
      </div>
    </section>
    <section class="book">
      <div class="heading"><h2>Order book</h2><span id="progress">0 / 3 filled</span></div>
      <div class="orders">${sequence.map(id => `<button class="order" id="order-${id}" aria-pressed="false">
        ${item(id)}
        <span class="info"><strong>${orders[id].title}${orders[id].batches > 1 ? " ×"+orders[id].batches : ""}</strong>
          <span class="requirements"></span>
        </span>
        <span class="price">${item("coin")}${orders[id].coins}</span>
        <span class="check" hidden>${line("M4 12L10 18 21 6")}</span>
      </button>`).join("")}</div>
      <button id="action">${star}<span>Brew Rose Elixir</span>${star}</button>
    </section>
    <section class="inventory" aria-label="Inventory">
      <div class="heading"><h2>Satchel</h2><span id="capacity"></span></div>
      <div class="slots">${Satchel.initial().slots.map((_, i) =>
        `<button class="slot" id="slot-${i}" aria-pressed="false">${star}</button>`).join("")}</div>
      <div class="bottom">
        <span id="feedback" role="status">Select a stack, then a slot to move it.</span>
        <div class="tools">
          <button id="split" aria-pressed="false" disabled>${line("M12 21V15M12 15L5 8V3M1 7L5 3 9 7M12 15L19 8V3M15 7L19 3 23 7")}Split one</button>
          <button id="return" disabled>${line("M9 5L3 10 9 15M3 10H15A6 6 0 0 1 15 22H11")}Return one</button>
        </div>
      </div>
    </section>
  </div>
</main>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`
await mkdir("dist", { recursive: true })
await writeFile("dist/inventory.html", html)
console.log("Open dist/inventory.html in a browser.")
