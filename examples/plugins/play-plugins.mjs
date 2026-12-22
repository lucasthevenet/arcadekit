import { controls } from "../shared/controls.mjs"
await controls("plugins", "Kite Festival", {
  body: `<div id="ui"></div>`,
  hint: "Save a flight, then pack the kite away. A save of a build with the kite does not fit one without it.",
  paper: "#192e31", accent: "#ffd397",
  css: `svg{display:block;width:100%;border-radius:16px}
    div[role=status]{text-align:center;margin-top:20px;color:var(--accent)}
    output{display:block;text-align:center;margin-top:14px}`
})
