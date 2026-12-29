import { standalone } from "../shared/standalone.mjs"

await standalone("attention", "Harbour", `<main></main><iframe srcdoc="<input>"></iframe>`, "")
