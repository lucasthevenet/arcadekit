// Rewrites each call of @arcadekit/three's four kinds as a preset that takes a handle, the
// change of the package's Breaking release note:
//
//   node tooling/codemod/three-handles.ts <file>...            rewrites the files
//   node tooling/codemod/three-handles.ts --dry-run <file>...  says what it would rewrite
//
//   Three.instances(name, { geometry, material, capacity, prepare, ...kind })
//     → Three.instances(Three.batch(name, { geometry, material, capacity, prepare }), { ...kind })
//   Three.instancesFrom(name, { from, look, free, capacity, prepare, ...kind })
//     → Three.instances(Three.batch(name, { from, look, free, capacity, prepare }), { ...kind })
//   Three.objects(name, { make, free, ...kind })
//     → Three.objects(Three.pool(name, { make, free }), { ...kind })
//   Three.objectsFrom(name, { from, make, free, ...kind })
//     → Three.objects(Three.pool(name, { from, make, free }), { ...kind })
//
// A kind is `of`, `without`, `transform`, `smooth`, `snap` and `color`, and a kind with `color`
// gets a batch with `color: true`. A property keeps the comments written before it.
//
// It rewrites the code of a .ts file, each ts block of a .md file, and each example of a doc
// comment: lines indented under the comment's text. It formats a .ts or .md file it rewrote with
// oxfmt, and an example it rewrote with oxfmt to the width the example has, with no semicolons,
// as the examples are written. It lists each call it leaves as it was, for a hand to finish:
// one whose options are no object literal, spread another object, or have a property it doesn't
// know, and an example that doesn't parse. A second run changes nothing.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseSync, visitorKeys } from "oxc-parser";
import type { Node } from "oxc-parser";

/** What a handle of each kind is made with, and the preset it becomes. */
const KINDS = {
  instances: { preset: "instances", handle: "batch" },
  instancesFrom: { preset: "instances", handle: "batch" },
  objects: { preset: "objects", handle: "pool" },
  objectsFrom: { preset: "objects", handle: "pool" },
} as const;
type Kind = keyof typeof KINDS;

const HANDLE = {
  batch: new Set([
    "geometry",
    "material",
    "capacity",
    "prepare",
    "from",
    "look",
    "free",
  ]),
  pool: new Set(["make", "free", "from"]),
} as const;
const PRESET = new Set(["of", "without", "transform", "smooth", "snap"]);

/** A change of a text: what goes from `start` to `end`. */
interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** What a run leaves as it was, by where it is. */
const left: string[] = [];

const field = (node: unknown, key: string): unknown =>
  typeof node === "object" && node !== null
    ? (node as Record<string, unknown>)[key]
    : undefined;

const isNode = (value: unknown): value is Node =>
  typeof field(value, "type") === "string";

const walk = (node: Node, visit: (node: Node) => void): void => {
  visit(node);
  for (const key of visitorKeys[node.type] ?? []) {
    const value: unknown = Reflect.get(node, key);
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child)) {
        walk(child, visit);
      }
    }
  }
};

const span = (node: unknown): { start: number; end: number } => ({
  start: Number(field(node, "start")),
  end: Number(field(node, "end")),
});

/** The line of an offset, from 1, for what a run lists. */
const lineOf = (text: string, at: number): number =>
  text.slice(0, at).split("\n").length;

/**
 * The edits that rewrite each call of a kind in some code, which is `where` to the list of what
 * is left as it was.
 */
const rewrite = (code: string, where: (at: number) => string): Edit[] => {
  const { program, errors } = parseSync("code.ts", code);
  if (errors.length > 0) {
    if (/\.(?:instances|objects)(?:From)?\(/u.test(code)) {
      left.push(`${where(0)}: the code doesn't parse`);
    }
    return [];
  }
  const edits: Edit[] = [];
  walk(program as unknown as Node, (node) => {
    if (node.type !== "CallExpression") {
      return;
    }
    const callee = field(node, "callee");
    const name = field(field(callee, "property"), "name");
    if (
      field(callee, "type") !== "MemberExpression" ||
      typeof name !== "string" ||
      !(name in KINDS) ||
      field(field(callee, "object"), "name") !== "Three"
    ) {
      return;
    }
    const kind = KINDS[name as Kind];
    const args = field(node, "arguments") as unknown[];
    const at = where(span(node).start);
    const options = args[1];
    if (args.length !== 2 || field(options, "type") !== "ObjectExpression") {
      left.push(`${at}: Three.${name} whose options are no object literal`);
      return;
    }
    const properties = field(options, "properties") as unknown[];
    const keys = properties.map((one) => field(field(one, "key"), "name"));
    // A preset that takes a handle already: its options have no look, and
    // spread no object that may hold one.
    if (
      kind.preset === name &&
      !keys.some(
        (key) => typeof key === "string" && HANDLE[kind.handle].has(key)
      )
    ) {
      if (properties.some((one) => field(one, "type") !== "Property")) {
        left.push(`${at}: Three.${name} whose options spread another object`);
      }
      return;
    }
    const handle: string[] = [];
    const preset: string[] = [];
    let colored = false;
    let from = span(options).start + 1;
    for (const property of field(options, "properties") as unknown[]) {
      // From where the property before it ends, so that its comments come with it.
      const { end } = span(property);
      const piece = code.slice(from, end).replace(/^,/u, "");
      from = end;
      const key = field(field(property, "key"), "name");
      if (field(property, "type") !== "Property" || typeof key !== "string") {
        left.push(`${at}: Three.${name} whose options spread another object`);
        return;
      }
      if (HANDLE[kind.handle].has(key)) {
        handle.push(piece);
      } else if (
        PRESET.has(key) ||
        (key === "color" && kind.handle === "batch")
      ) {
        preset.push(piece);
        colored ||= key === "color";
      } else {
        left.push(`${at}: Three.${name} with "${key}", which it doesn't know`);
        return;
      }
    }
    if (colored) {
      handle.push(" color: true");
    }
    // With no line break before its first property, oxfmt lays an object out
    // on one line when it fits, as it would one written anew.
    const object = (pieces: readonly string[]) =>
      `{ ${pieces.join(",").replace(/^\s+(?![/\s])/u, "")}${pieces.length > 0 ? " " : ""}}`;
    edits.push({
      ...span(node),
      text: `Three.${kind.preset}(Three.${kind.handle}(${code.slice(...Object.values(span(args[0])))}, ${object(handle)}), ${object(preset)})`,
    });
  });
  return edits;
};

const apply = (text: string, edits: readonly Edit[]): string =>
  edits
    .toSorted((a, b) => b.start - a.start)
    .reduce(
      (out, edit) => out.slice(0, edit.start) + edit.text + out.slice(edit.end),
      text
    );

const scratch = mkdtempSync(join(tmpdir(), "three-handles-"));

/** Formats an example of a doc comment with oxfmt, to a width, with no semicolons. */
const formatExample = (code: string, width: number): string | undefined => {
  const config = join(scratch, `width-${width}.json`);
  // The repository's options, oxfmt.config.ts's, at the example's width.
  writeFileSync(
    config,
    JSON.stringify({
      arrowParens: "always",
      printWidth: width,
      semi: false,
      trailingComma: "es5",
    })
  );
  try {
    return execFileSync(
      "pnpm",
      ["exec", "oxfmt", `--config=${config}`, "--stdin-filepath=example.ts"],
      { input: code, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }
    ).replace(/\n$/u, "");
  } catch {
    return undefined;
  }
};

/** The examples of a file's doc comments that it rewrites, as edits of the file. */
const examples = (file: string, text: string): Edit[] => {
  const { comments } = parseSync(file, text);
  const edits: Edit[] = [];
  for (const comment of comments) {
    if (comment.type !== "Block") {
      continue;
    }
    const body = text.slice(comment.start, comment.end);
    const lines = body.split("\n");
    // A line of the comment: what comes before its text, and its text.
    const parts = lines.map((line) => {
      const found = /^(\s*\*\s?)(.*)$/u.exec(line);
      return found === null
        ? { prefix: "", text: line }
        : { prefix: found[1]!, text: found[2]! };
    });
    for (let next = 0; next < parts.length; next++) {
      if (!/^ {2,}\S/u.test(parts[next]!.text)) {
        continue;
      }
      const first = next;
      let last = first;
      while (
        last + 1 < parts.length &&
        (/^ {2,}\S/u.test(parts[last + 1]!.text) ||
          (parts[last + 1]!.text.trim() === "" &&
            /^ {2,}\S/u.test(parts[last + 2]?.text ?? "")))
      ) {
        last++;
      }
      const run = parts.slice(first, last + 1);
      const indent = Math.min(
        ...run
          .filter((one) => one.text.trim() !== "")
          .map((one) => /^ */u.exec(one.text)![0].length)
      );
      const code = run.map((one) => one.text.slice(indent)).join("\n");
      const where = () => `${file}:${lineOf(text, comment.start) + first}`;
      const changes = rewrite(code, where);
      next = last;
      if (changes.length === 0) {
        continue;
      }
      const prefix = run[0]!.prefix;
      const rewritten = apply(code, changes);
      const formatted =
        formatExample(rewritten, 80 - prefix.length - indent) ?? rewritten;
      const out = formatted
        .split("\n")
        .map((line) =>
          line === ""
            ? prefix.trimEnd()
            : `${prefix}${" ".repeat(indent)}${line}`
        )
        .join("\n");
      // From the start of the run's first line to the end of its last.
      const startOf = (line: number) =>
        comment.start +
        lines.slice(0, line).reduce((sum, one) => sum + one.length + 1, 0);
      edits.push({
        start: startOf(first),
        end: startOf(last) + lines[last]!.length,
        text: out,
      });
    }
  }
  return edits;
};

/** The edits of a markdown file: each ts block's. */
const blocks = (file: string, text: string): Edit[] => {
  const edits: Edit[] = [];
  for (const found of text.matchAll(/^```ts[^\n]*\n([\s\S]*?)^```$/gmu)) {
    const start = found.index + found[0].indexOf("\n") + 1;
    const code = found[1]!;
    const where = (at: number) => `${file}:${lineOf(text, start + at)}`;
    for (const edit of rewrite(code, where)) {
      edits.push({
        start: start + edit.start,
        end: start + edit.end,
        text: edit.text,
      });
    }
  }
  return edits;
};

const dry = process.argv.includes("--dry-run");
const files = process.argv.slice(2).filter((one) => one !== "--dry-run");
const written: string[] = [];
for (const file of files) {
  const text = readFileSync(file, "utf8");
  let edits: Edit[];
  if (file.endsWith(".md")) {
    edits = blocks(file, text);
  } else {
    const where = (at: number) => `${file}:${lineOf(text, at)}`;
    // The examples first, by where the code's calls are not.
    const code = rewrite(text, where);
    edits = [
      ...code,
      ...examples(file, text).filter(
        (one) =>
          !code.some((edit) => edit.start < one.end && one.start < edit.end)
      ),
    ];
  }
  if (edits.length === 0) {
    continue;
  }
  console.log(`${file}: ${edits.length} rewritten`);
  if (!dry) {
    writeFileSync(file, apply(text, edits));
    written.push(file);
  }
}
if (written.length > 0) {
  execFileSync("pnpm", ["exec", "oxfmt", ...written], { stdio: "inherit" });
}
rmSync(scratch, { recursive: true, force: true });
for (const one of left) {
  console.log(`left as it was: ${one}`);
}
