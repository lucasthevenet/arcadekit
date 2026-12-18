import { readFile } from "node:fs/promises"
import { sections } from "./level.ts"

export const sources = await Promise.all(sections.map(id =>
  readFile(new URL("./levels/" + id + ".tmj", import.meta.url), "utf8")))
