import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { prepareShader } from "@vgpu/wgsl/prepare"
import { defineConfig, type Plugin } from "vite"

/**
 * WGSL with `#include "file.wgsl"`. Each file is pasted once, in order.
 *
 * vgpu's own loader has typed imports, but an imported module may not declare bindings. The ray tracer is a library of
 * functions that all read the same atlas and instance table, so it pastes text and hands the result to `prepareShader`.
 */
function wgsl(): Plugin {
  return {
    name: "kintsugi:wgsl",
    enforce: "pre",
    load(id) {
      if (!id.endsWith(".wgsl")) return null
      const seen = new Set<string>()
      const paste = (file: string): string => {
        if (seen.has(file)) return ""
        seen.add(file)
        this.addWatchFile(file)
        return readFileSync(file, "utf8").replace(/^#include "(.+)"$/gm, (_, name: string) =>
          paste(resolve(dirname(file), name))
        )
      }
      return `export default ${JSON.stringify(prepareShader(paste(id), id))}`
    }
  }
}

export default defineConfig({
  plugins: [wgsl()],
  build: { target: "es2022", chunkSizeWarningLimit: 2000 }
})
