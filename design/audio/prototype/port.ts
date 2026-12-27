/** The ported files of ion-rush stand in for those of the example, and the rest of it stays where it is. */
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"
import type { Plugin } from "vite"

const example = fileURLToPath(new URL("../../../examples/ion-rush/src/", import.meta.url))
const ported = fileURLToPath(new URL("./nodes/ion-rush/", import.meta.url))

export const port: Plugin = {
  name: "port",
  enforce: "pre",
  resolveId(source, importer) {
    if (!importer) return
    // The fonts are packages of the example.
    if (source.startsWith("@fontsource") && importer.startsWith(ported)) return this.resolve(source, `${example}web/main.ts`)
    if (!source.startsWith(".")) return
    const folder = [example, ported].find(folder => importer.startsWith(folder))
    if (folder === undefined) return
    const path = new URL(source, `file:///${importer.slice(folder.length)}`).pathname.slice(1)
    return [ported + path, example + path].find(existsSync)
  }
}
