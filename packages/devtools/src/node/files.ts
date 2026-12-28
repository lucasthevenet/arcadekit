import * as Effect from "effect/Effect"
import { mkdir, mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { File } from "../agent/answers.js"
import { ToolError } from "../agent/tools.js"

/** Write a file of a game into a new folder below the temporary one, whatever the game calls it. */
export const save = ({ name, text }: File) => Effect.tryPromise({
  async try() {
    const parent = join(tmpdir(), "arcadekit-devtools")
    await mkdir(parent, { recursive: true })
    const path = join(await mkdtemp(join(parent, "file-")), name.replace(/[^\w.-]+/g, "-").replace(/^\.+/, ""))
    await writeFile(path, text, { flag: "wx" })
    return { path, bytes: Buffer.byteLength(text) }
  },
  catch: cause => new ToolError({ message: "The file could not be written: " + (cause instanceof Error ? cause.message : String(cause)) })
})
