export const styles = `
:root {
  color-scheme: dark;
  --ink: #101317;
  --surface: #191e25;
  --edge: #2b323c;
  --text: #e9edf3;
  --muted: #98a6b7;
  --mint: #65e6bc;
  --mono: ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", monospace;
  font: 13px/1.45 system-ui, sans-serif;
  color: var(--text);
  background: var(--ink);
}
* { box-sizing: border-box }
[hidden] { display: none !important }
body { margin: 0; height: 100dvh; overflow: hidden }
button, input, select { font: inherit; color: inherit; min-width: 0 }
button, .icon {
  border: none; background: transparent; padding: 0; cursor: pointer; border-radius: 6px;
  display: inline-flex; gap: 6px; align-items: center; justify-content: center
}
svg { flex-shrink: 0 }
button:disabled { opacity: .4; cursor: default }
button:hover:enabled, .icon:hover { background: #ffffff0e; color: white }
:focus-visible, label:focus-within { outline: 2px solid var(--mint); outline-offset: -2px }
#launcher {
  width: 100%; height: 100%; font-weight: 600; border-radius: 20px;
  gap: 9px; border: 1px solid #ffffff30; background: var(--surface)
}
.mark, .live { color: var(--mint) }
main { display: flex; flex-direction: column; height: 100%; border: 1px solid #ffffff20; border-radius: 14px; overflow: hidden }
main > * { flex-shrink: 0 }
header, .line, .scale, nav, .filters, footer, .entities, .leaf {
  display: flex; align-items: center; gap: 8px
}
strong { font-weight: 600 }
header { padding: 10px 12px 10px 16px; background: var(--surface); border-bottom: 1px solid var(--edge); gap: 5px }
header strong, .subtitle { font-size: 14px; letter-spacing: -.25px }
header .mark { margin-right: 4px }
.subtitle, .muted, .arrow, .arity, #range, .scale, .icon, #rate { color: var(--muted) }
.icon { width: 30px; height: 30px; position: relative }
#position { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer }
#status {
  margin: 0 5px 0 auto; display: inline-flex; gap: 6px; align-items: center;
  font: 600 11px var(--mono); text-transform: uppercase; letter-spacing: .7px
}
#status::before, .lamp { content: ""; border-radius: 50%; background: currentColor; width: 7px; height: 7px }
.idle, .pending, .changed, #notice { color: #ffcc80 }
.transport { padding: 13px 16px 9px; font: 12px var(--mono) }
.line { gap: 4px }
.line .icon { color: var(--text) }
#pause { width: 34px; margin-right: 4px; background: var(--mint); color: #0c2c24 }
#pause:hover { background: #92f7d4 }
#pause:focus-visible { outline-color: white }
#tick { margin-left: auto; font-size: 14px; font-weight: bold; white-space: nowrap }
#rate { border-left: 1px solid #404b58; margin-left: 6px; padding-left: 9px; white-space: nowrap }
.track { position: relative; height: 23px; margin: 6px 0 1px }
.rail { position: absolute; inset: 10px 6px auto; background: #394250; height: 3px; border-radius: 2px }
#played { height: 100%; background: #519e89; border-radius: 2px }
#markers i { width: 2px; height: 11px; position: absolute; top: -4px; background: currentColor }
#cursor {
  position: absolute; margin: 0; width: 100%; height: 100%;
  background: transparent; cursor: ew-resize; appearance: none
}
#cursor::-webkit-slider-thumb { appearance: none; width: 12px; height: 16px; border-radius: 4px; background: var(--mint); box-shadow: 0 0 0 2px var(--ink) }
#cursor::-moz-range-thumb { width: 12px; height: 16px; border: none; border-radius: 4px; background: var(--mint) }
.scale { justify-content: space-between; font-size: 11px; min-height: 14px }
#notice { text-align: center; font: 11px system-ui, sans-serif }
nav { border-block: 1px solid var(--edge); padding: 0 12px; gap: 2px }
nav button:not(.icon) { height: 42px; padding: 0 9px; font-weight: 550; color: var(--muted); border-radius: 0 }
nav button[aria-pressed=true] { box-shadow: inset 0 -2px var(--mint); color: var(--mint) }
#count { padding: 1px 5px; background: #ffffff0d; font: 11px var(--mono); border-radius: 5px }
#clear { margin-left: auto }
.filters { padding: 12px 14px 6px }
.filters > * { border: 1px solid #343e4b; border-radius: 7px; padding: 6px 9px; background: var(--surface); font-size: 12px }
#query { flex: 1 }
#content {
  flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; overflow-anchor: none;
  min-height: 0; padding: 8px 14px 12px; scrollbar-width: thin; scrollbar-color: #3a4656 transparent
}
.stack { display: grid; gap: 4px; margin: 5px 0 9px }
.scene, .log {
  display: flex; width: 100%; justify-content: flex-start; text-align: left; gap: 9px;
  padding: 9px 10px; border: 1px solid transparent
}
.scene { background: var(--surface); border-color: var(--edge); border-radius: 8px }
.scene[aria-pressed=true] { border-color: #376557; background: #182925 }
.scene strong, .log strong, .log .muted { overflow: hidden; white-space: nowrap; text-overflow: ellipsis }
.scene strong { font-size: 14px }
.scene .status { margin-left: auto; color: #c2cddc; font-size: 12px; text-transform: capitalize }
.scene .muted, .log .muted, .pending { font: 12px var(--mono); white-space: nowrap }
.lamp { color: #8692a2; flex-shrink: 0 }
.lamp.active { color: var(--mint) }
.lamp.paused { color: #ffcc80 }
.entities { padding: 2px 0 8px }
.entity { width: 7ch; padding: 4px 6px; background: var(--surface); border: 1px solid #374250; border-radius: 5px; font: 12px var(--mono); appearance: textfield }
.entity::-webkit-inner-spin-button { appearance: none }
.entities .total { margin-left: auto; font-size: 12px }
.branch, .leaf { width: 100%; min-height: 29px; justify-content: flex-start; text-align: left; padding: 4px 5px }
.branch .arrow { display: flex }
.branch[aria-expanded=true] .arrow { transform: rotate(90deg); color: var(--mint) }
.key, .leaf code, del { overflow-wrap: anywhere; min-width: 0 }
.group > .branch .key { font-weight: 600; font-family: system-ui, sans-serif }
.group { padding-block: 4px 6px; border-bottom: 1px solid var(--edge) }
.arity { font: 11px var(--mono) }
.children { margin-left: 12px; padding-left: 9px; border-left: 1px solid var(--edge); font: 12px var(--mono) }
.leaf { font: 12px/1.5 var(--mono) }
.leaf .key { margin-right: auto; color: #c3cedb; flex-shrink: 0; max-width: 45% }
.leaf code, del { font: inherit; white-space: pre-wrap; text-align: right }
.leaf:hover { background: #ffffff07; border-radius: 5px }
del { color: var(--muted) }
.number, .Action { color: #8fc2ff }
.boolean, .Transition { color: #c6a6ff }
.string, .Event { color: var(--mint) }
.Rejected, .Failed { color: #ff9a94 }
.log { padding-inline: 5px; border-bottom-color: var(--edge); border-radius: 0; font-size: 12px }
.log[aria-expanded=true] { background: var(--surface) }
.log .muted:first-child { min-width: 45px; flex-shrink: 0 }
.log .muted:last-child { margin-left: auto; max-width: 31% }
.badge { font: 11px var(--mono); padding: 3px 5px; background: color-mix(in srgb, currentColor 10%, transparent); border-radius: 4px }
.empty { text-align: center; padding: 44px 18px; line-height: 1.6 }
.empty p { color: var(--muted); margin: 6px auto 0; max-width: 30ch }
.more { width: 100%; padding: 8px; color: var(--mint) }
footer { padding: 10px 14px; border-top: 1px solid var(--edge); background: var(--surface); font-size: 12px }
footer button { border: 1px solid #374250; background: #232b35; padding: 6px 10px; font-weight: 550 }
#range { font: 11px var(--mono); margin-right: auto }
.modes { display: flex; align-items: center; gap: 2px; font-size: 12px; margin: 3px 0 10px }
.modes button { padding: 5px 8px; color: var(--muted) }
.modes [aria-pressed=true] { background: #65e6bc19; color: var(--mint) }
#collisions { margin-left: auto; border: 1px solid var(--edge) }
#collisions::before { content: ""; width: 7px; height: 7px; border: 1px solid; border-radius: 2px }
#collisions[aria-pressed=true]::before { background: currentColor }
.totals { display: grid; gap: 6px; grid-template-columns: repeat(3,minmax(0,1fr)); margin-bottom: 5px }
.totals div { border-radius: 7px; background: var(--surface); padding: 6px 10px }
.totals span { font-size: 11px }
.totals strong { display: block; font: bold 14px/1.5 var(--mono) }
.metric { display: flex; align-items: center; justify-content: space-between; gap: 6px; font-size: 12px; padding: 5px 2px }
.metric code { white-space: nowrap; font: 12px var(--mono) }
.metric span:first-child { white-space: nowrap; text-overflow: ellipsis; overflow: hidden }
.groupTitle { font-weight: 600; border-bottom: 1px solid var(--edge); padding-bottom: 6px; margin-bottom: 2px }
.chart { width: 100%; height: 66px; cursor: crosshair; display: block; margin-bottom: 7px; border-radius: 4px;
  background: repeating-linear-gradient(0deg,#27313b 0px 1px,#191e25 1px 16px) }
.system small { font: 11px var(--mono); margin-left: 7px }
.system span { flex: 1 }
.system code { min-width: 9ch; text-align: right }
.trackTime { width: 30%; height: 6px; border-radius: 2px; position: relative; overflow: hidden; background: var(--edge) }
.trackTime i { position: absolute; top: 0; bottom: 0; min-width: 1px; background: var(--mint) }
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
  #count, #range, #collisions::before { display: none }
  .modes { flex-wrap: wrap }
  nav button:not(.icon) { font-size: 12px }
  footer { justify-content: flex-end }
}
@media (max-height: 420px) {
  header, .transport, footer { padding-block: 4px }
  .track { margin-top: 0 }
  nav button:not(.icon) { height: 32px }
}
`
