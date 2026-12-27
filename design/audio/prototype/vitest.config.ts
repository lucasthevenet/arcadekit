import { existsSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vitest/config"

const here = dirname(fileURLToPath(import.meta.url)), changed = resolve(here, "ion-rush"), whole = resolve(here, "../../../examples/ion-rush")
export default defineConfig({
  root: here,
  // `ion-rush` holds only the files that change. All others are those of the example, as `rootDirs` says to TypeScript.
  plugins: [{
    name: "the rest of ion-rush",
    enforce: "pre",
    resolveId(id, importer) {
      if (!importer || !id.startsWith(".")) return null
      const at = resolve(dirname(importer), id)
      const own = at.startsWith(whole) ? at.replace(whole, changed) : at
      if (own.startsWith(changed) && existsSync(own)) return own
      return own.startsWith(changed) ? own.replace(changed, whole) : null
    }
  }],
  test: { include: ["*.test.ts", "ion-rush/test/*.test.ts"] }
})
