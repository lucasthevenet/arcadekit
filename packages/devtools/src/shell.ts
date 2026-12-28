/**
 * The static markup of the inspector. Only static text lives here: node paths, tags and every game value are
 * inserted as text, so nothing a game holds can become markup.
 */
import { icon } from "./icons.js"
import { logo } from "./assets.js"

const mark = `<span aria-hidden="true" class="mark">${logo}</span>`

const corner = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
  <rect x="1" y="2" width="14" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/>
  <rect x="8" y="8" width="5" height="4" rx=".6" fill="currentColor"/></svg>`

const button = (id: string, title: string, glyph: Parameters<typeof icon>[0]) =>
  `<button class="icon" id="${id}" aria-label="${title}" title="${title}">${icon(glyph)}</button>`

export const frame = `
<button id="launcher" aria-label="Open Arcadekit inspector">${mark} <span id="launch">Inspect</span></button>
<main hidden aria-label="Arcadekit inspector">
  <header>
    ${mark}<strong>Arcadekit</strong><span class="subtitle">Inspector</span>
    <span id="status"></span>
    <button class="icon" id="position" title="Move to corner" aria-label="Inspector position" popovertarget="corners">${corner}</button>
    <div id="corners" popover role="group" aria-label="Move to corner">
      <button value="TopLeft">${corner} Top left</button>
      <button value="TopRight">${corner} Top right</button>
      <button value="BottomLeft">${corner} Bottom left</button>
      <button value="BottomRight">${corner} Bottom right</button>
    </div>
    ${button("close", "Minimize inspector", "close")}
  </header>
  <section class="transport">
    <div class="line">
      ${button("pause", "Pause game", "pause")}
      ${button("previous", "Previous tick", "previous")}${button("next", "Next tick", "next")}
      ${button("latest", "Go to latest tick", "latest")}
      <select id="session" aria-label="What to inspect" hidden></select>
      <span id="tick"></span><span id="rate"></span>
    </div>
    <div class="track">
      <div class="rail"><div id="played"></div><div id="markers"></div></div>
      <input type="range" id="cursor" aria-label="Inspect tick" min="0" max="0" step="1"/>
    </div>
    <div class="scale"><span id="oldest"></span><span id="notice" role="status"></span><span id="newest"></span></div>
  </section>
  <nav aria-label="Inspect">
    <button id="nodes">${icon("stack")} Nodes</button>
    <button id="activity">${icon("activity")} Activity <span id="count"></span></button>
    <button id="world">${icon("world")} World</button>
    <button id="profile">${icon("profile")} Profile</button>
    ${button("clear", "Clear history", "clear")}
  </nav>
  <div class="filters" hidden>
    <input type="search" id="query" placeholder="Filter by name or node" aria-label="Filter activity"/>
    <select id="kind" aria-label="Activity kind">
      <option value="">All activity</option><option>Input</option>
      <option>Emitted</option><option>Transition</option><option>Log</option>
    </select>
  </div>
  <div id="content" tabindex="0"></div>
  <footer>
    <span id="range"></span>
    <input type="file" id="file" accept="application/json,.json" hidden/>
    <button id="load" title="Open a checkpoint or a replay">${icon("stack")} Open</button>
    <button id="report" title="Download profile">${icon("download")} Profile</button>
    <button id="checkpoint" title="Download the selected checkpoint">${icon("download")} Checkpoint</button>
    <button id="replay" title="Download the session recording">${icon("download")} Replay</button>
  </footer>
</main>`
