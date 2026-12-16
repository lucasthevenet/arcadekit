import { logo } from "./assets.js"

const paths = {
  pause: "M8 5v14M16 5v14",
  play: "M6 4l13 8-13 8z",
  previous: "M5 5v14M18 5l-9 7 9 7z",
  next: "M19 5v14M6 5l9 7-9 7z",
  latest: "M4 6l6 6-6 6M11 6l6 6-6 6M21 5v14",
  close: "M6 6l12 12M6 18L18 6",
  clear: "M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0M6.5 17.5l11-11",
  download: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  stack: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  activity: "M2 12h5l3-8 4 16 3-8h5",
  profile: "M4 20V9m5 11V4m6 16v-7m5 7V6",
  world: "M12 2 3 7v10l9 5 9-5V7zM3 7l9 5 9-5M12 12v10",
  chevron: "M9 5l7 7-7 7"
}

export function icon(name: keyof typeof paths) {
  return `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="${paths[name]}"/></svg>`
}

const mark = `<span aria-hidden="true" class="mark">${logo}</span>`

const corner = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
  <rect x="1" y="2" width="14" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/>
  <rect x="8" y="8" width="5" height="4" rx=".6" fill="currentColor"/></svg>`

const button = (id: keyof typeof paths, title: string) =>
  `<button class="icon" id="${id}" aria-label="${title}" title="${title}">${icon(id)}</button>`

// Only static markup lives here. Scene names, tags and all game values are inserted as text nodes.
export const shell = `
<button id="launcher" aria-label="Open Arcadekit inspector">${mark} Inspect</button>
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
    ${button("close", "Minimize inspector")}
  </header>
  <section class="transport">
    <div class="line">
      ${button("pause", "Pause game")}
      ${button("previous", "Previous tick")}${button("next", "Next tick")}${button("latest", "Go to latest tick")}
      <span id="tick"></span><span id="rate"></span>
    </div>
    <div class="track">
      <div class="rail"><div id="played"></div><div id="markers"></div></div>
      <input type="range" id="cursor" aria-label="Inspect tick" min="0" max="0" step="1"/>
    </div>
    <div class="scale"><span id="oldest"></span><span id="notice" role="status"></span><span id="newest"></span></div>
  </section>
  <nav aria-label="Inspect">
    <button id="scenes">${icon("stack")} Scenes</button>
    <button id="activity">${icon("activity")} Activity <span id="count"></span></button>
    <button id="world">${icon("world")} World</button>
    <button id="profile">${icon("profile")} Profile</button>
    ${button("clear", "Clear history")}
  </nav>
  <div class="filters" hidden>
    <input type="search" id="query" placeholder="Filter by name or scene" aria-label="Filter activity"/>
    <select id="kind" aria-label="Activity kind">
      <option value="">All activity</option><option>Action</option><option>Rejected</option>
      <option>Event</option><option>Transition</option><option>Failed</option>
    </select>
  </div>
  <div id="content" tabindex="0"></div>
  <footer>
    <span id="range"></span>
    <button id="report" title="Download profile">${icon("download")} Profile</button>
    <button id="checkpoint" title="Download selected checkpoint">${icon("download")} Checkpoint</button>
    <button id="replay" title="Download retained replay">${icon("download")} Replay</button>
  </footer>
</main>`
