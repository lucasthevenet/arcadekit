// Write a WASM file as a module of text, which every bundler and Node load without a setting.
import { readFileSync, writeFileSync } from "node:fs"

const [, , from, to, version] = process.argv
const bytes = readFileSync(from)
const imports = WebAssembly.Module.imports(new WebAssembly.Module(bytes)).map(({ module, name }) => `${module}.${name}`)
writeFileSync(to, `// Written by native/build.sh from Jolt ${version}. Do not edit.\nexport default "${bytes.toString("base64")}"\n`)
console.log(`${bytes.length} bytes, imports ${imports.join(", ") || "nothing"}`)
