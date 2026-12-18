import { mkdir, readFile, writeFile } from "node:fs/promises"
import { build } from "esbuild"
import { Diver, tiles, vault } from "./progression.ts"
import { icon, ocean, sprites } from "./reef-art.mjs"

const [bundle, css] = await Promise.all([
  build({ entryPoints: ["examples/progression/progression-view.ts"], bundle: true, minify: true, write: false }),
  readFile(new URL("./reef.css", import.meta.url), "utf8")
])
const loop = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.4" aria-hidden="true">
  <path d="M4 5V11H10M4 11A8 8 0 1 1 6 18"/></svg>`
const labels = { Fins: "Move diagonally", Tank: "+4 air per rank", Magnet: "Pull in nearby pearls" }
const order = Object.keys(labels)
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reef Runner · Arcadekit</title>
<style>${css}</style>
${sprites}
<main>
  <header>
    <div class="brand">${icon("gold")}<h1>Reef <span>Runner</span></h1></div>
    <button id="reset" aria-label="Restart dive" title="Restart (R)">${loop}<span>Restart</span></button>
  </header>
  <div class="game">
    <section class="water" aria-label="Dive">
      <div class="gauges">
        <div class="gauge"><div><strong id="level"></strong><span id="xp"></span></div>
          <div class="meter"><i id="xpFill"></i></div>
        </div>
        <div class="gauge"><div><strong>Air</strong><span id="air"></span></div>
          <div class="meter"><i id="airFill"></i></div>
        </div>
      </div>
      <div class="sea">
        ${ocean}
        <div class="grid">
          ${tiles.map((tile,i) => `<button id="cell-${i}" class="cell" disabled>${
            tile === "P" ? icon("pearl") : tile === "G" ? icon("gold") : tile === "#" ? icon("rock") :
              i === vault ? icon("lock") + icon("vault") : ""}</button>`).join("")}
          <div id="diver">${icon("sub")}</div>
        </div>
        <section id="victory" aria-label="Vault opened" hidden>
          <div>${icon("vault")}<h2>Vault opened!</h2><p id="score"></p><button id="again">Dive again</button></div>
        </section>
      </div>
      <div class="message" role="status"><span id="notice"></span></div>
    </section>
    <aside>
      <div class="heading"><h2>Upgrades</h2><span class="balance">${icon("point")}<span id="points"></span></span></div>
      <div class="skills">${order.map((skill,i)=>`
        <button class="skill" id="${skill}" aria-keyshortcuts="${i+1}" disabled>
          ${icon(skill)}
          <span class="details">
            <strong>${skill}<span class="ranks">${Diver.get(skill).costs.map(()=>"<i></i>").join("")}</span></strong>
            <span class="desc">${labels[skill]}</span>
            <span class="price">${icon("point")}<span id="${skill}Cost"></span></span>
          </span>
        </button>`).join("")}
      </div>
      <button id="respec">${loop}Reassign points</button>
      <div class="goal">${icon("lock")}<span id="goal"></span></div>
    </aside>
  </div>
  <footer>
    <span class="legend">${icon("pearl")} 10 XP ${icon("gold")} 30 XP</span>
    <span class="controls"><kbd>↑</kbd><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> Move <kbd>1</kbd>–<kbd>3</kbd> Upgrade</span>
  </footer>
</main>
<script>${bundle.outputFiles[0].text.replaceAll("</script", "<\\/script")}</script>
</html>`
await mkdir("dist", { recursive: true })
await writeFile("dist/progression.html", html)
console.log("Open dist/progression.html in a browser.")
