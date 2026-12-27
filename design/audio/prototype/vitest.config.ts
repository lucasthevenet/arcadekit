import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"
import { port } from "./port.ts"

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [port],
  test: { include: ["rules.test.ts"] }
})
