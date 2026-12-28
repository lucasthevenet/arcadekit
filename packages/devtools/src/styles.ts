import { fontFaces } from "./assets.js"

export const accent = "#b9a7ff"
export const green = "#86e1c4"

export const styles = `
${fontFaces}
:root {
  color-scheme: dark;
  --surface: #10132d;
  --panel: #191c3a;
  --edge: #303456;
  --rim: #434675;
  --ink: #fcf8ef;
  --text: #c8cbe6;
  --muted: #a5a9cb;
  --accent: ${accent};
  --tint: #2d285a;
  --gold: #ffda62;
  --sans: "Geist Variable", system-ui, sans-serif;
  --mono: "JetBrains Mono Variable", ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font: 13px/1.45 var(--sans);
  font-feature-settings: "ss01";
  color: var(--text);
  background: var(--surface);
}
* { box-sizing: border-box }
[hidden] { display: none !important }
body { margin: 0; height: 100dvh; overflow: hidden }
button, input, select { font: inherit; color: inherit; min-width: 0 }
button {
  border: none; background: transparent; padding: 0; cursor: pointer; border-radius: 6px;
  display: inline-flex; gap: 6px; align-items: center; justify-content: center
}
svg { flex-shrink: 0 }
button:disabled { opacity: .4; cursor: default }
button:hover:where(:enabled) { background: #ffffff0e; color: var(--ink) }
:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
#launcher {
  width: 100%; height: 100%; font-weight: 600; color: var(--ink); border-radius: 20px;
  gap: 8px; border: 1px solid var(--rim); background: var(--panel)
}
#launcher:hover { border-color: var(--accent); background: var(--tint) }
.mark { width: 24px; flex: none }
.mark svg { display: block; width: 100% }
.live { color: var(--accent) }
main { display: flex; flex-direction: column; height: 100%; border: 1px solid var(--rim); border-radius: 14px; overflow: hidden }
main > * { flex-shrink: 0 }
header, .line, .scale, nav, .filters, footer, .entities, .leaf {
  display: flex; align-items: center; gap: 8px
}
strong { font-weight: 600; color: var(--ink) }
header { padding: 10px 12px 10px 16px; background: var(--panel); border-bottom: 1px solid var(--edge); gap: 6px }
header strong { font: 28px/.9 "Jersey 10", var(--sans); font-size-adjust: cap-height calc(750 / 1400) }
.subtitle { margin-left: 2px }
.subtitle, .muted, .arrow, .arity, #range, .scale, .icon, #rate { color: var(--muted) }
.icon { width: 30px; height: 30px }
#corners {
  inset: 46px 12px auto auto; margin: 0; padding: 6px; width: min(238px, 100% - 24px);
  border-radius: 9px; border: 1px solid var(--rim); background: var(--panel); color: var(--text);
  box-shadow: 0 6px 24px #05061980; font: 500 12px var(--sans)
}
#corners:popover-open { display: grid; grid-template-columns: 1fr 1fr; gap: 4px }
#corners button { min-height: 38px; justify-content: flex-start; padding: 5px 8px }
#position:has(+ :popover-open), #corners [aria-pressed=true] { background: var(--tint); color: var(--accent) }
button[value=TopLeft] svg { transform: rotate(180deg) }
button[value=TopRight] svg { transform: scaleY(-1) }
button[value=BottomLeft] svg { transform: scaleX(-1) }
#status {
  margin: 0 5px 0 auto; display: inline-flex; gap: 6px; align-items: center;
  font: 600 11px var(--mono); text-transform: uppercase; letter-spacing: .7px
}
#status::before { content: ""; border-radius: 50%; background: currentColor; width: 7px; height: 7px }
.idle, .changed, #notice { color: var(--gold) }
.transport { padding: 13px 16px 9px; font: 12px var(--mono) }
.line { gap: 4px }
.line .icon, #tick { color: var(--ink) }
#pause { width: 34px; margin-right: 4px; background: var(--accent); color: var(--surface) }
#pause:hover { background: #d5caff }
#pause:focus-visible { outline-color: var(--ink); outline-offset: 2px }
#tick { margin-left: auto; font-size: 14px; font-weight: bold; white-space: nowrap }
#rate { border-left: 1px solid var(--rim); margin-left: 6px; padding-left: 9px; white-space: nowrap }
.track { position: relative; height: 23px; margin: 6px 0 1px }
.rail { position: absolute; inset: 10px 6px auto; background: var(--rim); height: 3px; border-radius: 2px }
#played { height: 100%; background: var(--accent); opacity: .65; border-radius: 2px }
#markers i { width: 2px; height: 11px; position: absolute; top: -4px; background: currentColor }
#cursor {
  position: absolute; margin: 0; width: 100%; height: 100%;
  background: transparent; cursor: ew-resize; appearance: none
}
#cursor::-webkit-slider-thumb { appearance: none; width: 12px; height: 16px; border-radius: 4px; background: var(--accent); box-shadow: 0 0 0 2px var(--surface) }
#cursor::-moz-range-thumb { width: 12px; height: 16px; border: none; border-radius: 4px; background: var(--accent) }
.scale { justify-content: space-between; font-size: 11px; min-height: 14px }
#notice { text-align: center; font: 11px var(--sans) }
nav { border-block: 1px solid var(--edge); padding: 0 12px; gap: 2px }
nav button:not(.icon) { height: 42px; padding: 0 9px; font-weight: 550; color: var(--muted); border-radius: 0 }
nav button[aria-pressed=true] { box-shadow: inset 0 -2px var(--accent); color: var(--accent) }
#count { padding: 1px 5px; background: var(--panel); font: 11px var(--mono); border-radius: 5px }
nav button[aria-pressed=true] #count { background: var(--tint) }
#clear { margin-left: auto }
.filters { padding: 12px 14px 6px }
.filters > * { border: 1px solid var(--rim); border-radius: 6px; padding: 6px 9px; background: var(--panel); font-size: 12px }
#session {
  border: 1px solid var(--rim); border-radius: 6px; padding: 3px 6px; background: var(--panel);
  font: 11px var(--mono); max-width: 45%; margin-left: 6px
}
#query { flex: 1 }
#query::placeholder { color: var(--muted) }
main.bare :is(.track, .scale, nav, .filters, footer), main.bare .line > :not(#session) { display: none }
main.bare .transport:has(#session[hidden]) { display: none }
#content {
  flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; overflow-anchor: none;
  min-height: 0; padding: 8px 14px 12px; scrollbar-width: thin; scrollbar-color: var(--rim) transparent
}
.stack { display: grid; gap: 4px; margin: 5px 0 9px }
.node, .log {
  display: flex; width: 100%; justify-content: flex-start; text-align: left; gap: 9px;
  padding: 9px 10px; border: 1px solid transparent
}
.node { background: var(--panel); border-color: var(--edge); border-radius: 6px; width: auto; padding-block: 6px }
.node[aria-pressed=true] { border-color: var(--rim); background: var(--tint) }
.node strong, .node .muted, .log strong, .log .muted { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
.node strong { font-size: 13px }
.node .status { margin-left: auto; font-size: 12px; text-transform: capitalize; color: var(--accent) }
.node .muted, .log .muted { font: 12px var(--mono); white-space: nowrap }
.node .muted:last-child { flex-shrink: 0 }
.held { padding: 0 2px 6px }
p.muted { margin: 4px 5px }
.entities { padding: 2px 0 8px }
.entity { width: 7ch; padding: 4px 6px; background: var(--panel); border: 1px solid var(--rim); border-radius: 5px; font: 12px var(--mono); appearance: textfield }
.entity::-webkit-inner-spin-button { appearance: none }
.entities .total { margin-left: auto; font-size: 12px }
.branch, .leaf { width: 100%; min-height: 29px; justify-content: flex-start; text-align: left; padding: 4px 5px }
.branch .arrow { display: flex }
.branch[aria-expanded=true] .arrow { transform: rotate(90deg); color: var(--accent) }
.key, .leaf code, del { overflow-wrap: anywhere; min-width: 0 }
.group > .branch .key { font-weight: 600; color: var(--ink) }
.group { padding-block: 4px 6px; border-bottom: 1px solid var(--edge) }
.arity { font: 11px var(--mono) }
.children { margin-left: 12px; padding-left: 9px; border-left: 1px solid var(--edge); font: 12px var(--mono) }
.leaf { font: 12px/1.5 var(--mono) }
.leaf .key { margin-right: auto; flex-shrink: 0; max-width: 45% }
.leaf code, del { font: inherit; white-space: pre-wrap; text-align: right }
.leaf:hover { background: #ffffff07; border-radius: 5px }
del { color: var(--muted) }
.number { color: #8fc2ff }
.boolean, .Transition { color: var(--accent) }
.string, .Emitted { color: ${green} }
.Input, .Log { color: var(--ink) }
.Warn { color: var(--gold) }
.Error, .Fatal { color: #ff9c9c }
.log { padding-inline: 5px; border-bottom-color: var(--edge); border-radius: 0; font-size: 12px }
.log[aria-expanded=true] { background: var(--panel) }
.log .muted:first-child { min-width: 45px; flex-shrink: 0 }
.log .muted:last-child { margin-left: auto; max-width: 31% }
.badge { font: 11px var(--mono); padding: 3px 5px; background: color-mix(in srgb, currentColor 10%, transparent); border-radius: 4px }
.empty { text-align: center; padding: 44px 18px; line-height: 1.6 }
.empty p { color: var(--muted); margin: 6px auto 0; max-width: 30ch }
.more { width: 100%; padding: 8px; color: var(--accent) }
footer { padding: 10px 14px; border-top: 1px solid var(--edge); background: var(--panel); font-size: 12px }
footer button { border: 1px solid var(--rim); background: #242748; padding: 6px 10px; font-weight: 550 }
footer button:hover:enabled { border-color: var(--accent); color: var(--accent) }
#range { font: 11px var(--mono); margin-right: auto }
.modes { display: flex; align-items: center; gap: 2px; font-size: 12px; margin: 3px 0 10px }
.modes button { padding: 5px 8px; color: var(--muted) }
.modes [aria-pressed=true] { background: var(--tint); color: var(--accent) }
#collisions { margin-left: auto; border: 1px solid var(--edge) }
#collisions::before { content: ""; width: 7px; height: 7px; border: 1px solid; border-radius: 2px }
#collisions[aria-pressed=true]::before { background: currentColor }
.totals { display: grid; gap: 6px; grid-template-columns: repeat(3,minmax(0,1fr)); margin-bottom: 5px }
.totals div { border-radius: 6px; background: var(--panel); padding: 6px 10px }
.totals span { font-size: 11px }
.totals strong { display: block; font: bold 14px/1.5 var(--mono) }
.metric { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 12px; padding: 5px 2px }
.metric code { white-space: nowrap; font: 12px var(--mono) }
.metric span:first-child { white-space: nowrap; text-overflow: ellipsis; overflow: hidden }
.groupTitle { font-weight: 600; border-bottom: 1px solid var(--edge); padding-bottom: 6px; margin-bottom: 2px }
.chart { width: 100%; height: 66px; cursor: crosshair; display: block; margin-bottom: 7px; border-radius: 4px;
  background: repeating-linear-gradient(0deg,var(--edge) 0px 1px,var(--panel) 1px 16px) }
.system small { font: 11px var(--mono); margin-left: 7px }
.system span { flex: 1 }
.system code { min-width: 9ch; text-align: right }
.trackTime { width: 30%; height: 6px; border-radius: 2px; position: relative; overflow: hidden; background: var(--edge) }
.trackTime i { position: absolute; left: 0; top: 0; bottom: 0; min-width: 1px; background: var(--accent) }
@media (max-width: 456px) {
  nav { padding: 0 6px }
  nav button:not(.icon) { padding: 0 6px }
  nav svg, .subtitle, #rate { display: none }
  #clear svg { display: block }
  .modes button { padding: 5px 4px; font-size: 11px }
  .totals div { padding: 5px 6px }
  .totals strong { font-size: 12px }
  .trackTime { width: 22% }
  footer svg { display: none }
  .log { gap: 5px }
  footer button { padding-inline: 6px }
  #content { padding-inline: 8px }
}
@media (max-width: 345px) {
  header { padding-inline: 10px 6px; gap: 4px }
  header .mark { width: 20px }
  header strong { font-size: 25px }
  #count, #range, #collisions::before { display: none }
  .modes { flex-wrap: wrap }
  nav button:not(.icon) { font-size: 12px }
  footer { justify-content: flex-end }
}
@media (max-height: 420px) {
  header, .transport, footer { padding-block: 4px }
  #corners { top: 39px }
  .track { margin-top: 0 }
  nav button:not(.icon) { height: 32px }
}
`
