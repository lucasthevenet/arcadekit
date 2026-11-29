// Moves the packages' source files to where tooling/layout/moves.json says, and rewrites what
// names them, so a step of the layout is the output of one command:
//
//   node tooling/layout/move.ts --step <n>      the rows of one step
//   node tooling/layout/move.ts --through <n>   each step up to n, in turn
//   node tooling/layout/move.ts --step <n> --dry-run
//
// It refuses a tree with changes, a row whose new name is taken, and a step it cannot finish:
// an import that resolves to no file, or a path two packages share named from outside both.
// Everything is computed from the tree as it stands before anything moves, and a step whose
// rows are all done already changes nothing, so a second run is a no-op.
//
// What it rewrites, in every tracked text file but those `skip` lists and this folder's:
// - Each relative import, export, import(), import type, `new URL(…, import.meta.url)` and
//   `import.meta.glob` of a moved file, or from one, as the relative path from the file's new
//   place to its target's, in the same form: with or without `.ts`, or a folder for its index.
// - Each mention of a moved file's or folder's path, from the repository root, or from its
//   package (src/…) when the mentioning file is in that package or only one package has it.
// - Each mention of a moved entry, such as arcadekit/net/Session, longest first; in the files
//   `subpathLiterals` lists, a quoted subpath too, "net/Session" or "./net".
// - The values of the site's table of moved addresses, and a row for each moved entry's page.
// - Each package.json's `exports`, from the moved `source` of each entry.
// Then it formats the files it wrote with oxfmt, whose sorting can reorder their imports.
// same-build.ts imports what it needs to check that the build is the same.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

import { parseSync, visitorKeys } from "oxc-parser";
import type { Node } from "oxc-parser";

const { basename, dirname, join, normalize, relative } = posix;

/** This folder, and the repository's root, two folders up. */
const here = dirname(fileURLToPath(import.meta.url));
export const root = normalize(join(here, "../.."));
const own = `${relative(root, here)}/`;

interface Row {
  readonly to: string;
  readonly step: number;
}

/** tooling/layout/moves.json: each row's old name, new name and step, and the files to treat apart. */
interface Moves {
  readonly files: Readonly<Record<string, Row>>;
  readonly folders: Readonly<Record<string, Row>>;
  readonly entries: Readonly<Record<string, Row>>;
  readonly optional: { readonly files: Readonly<Record<string, Row>> };
  readonly subpathLiterals: { readonly files: readonly string[] };
  readonly redirects: { readonly file: string };
  readonly skip: { readonly files: readonly string[] };
}

export const moves: Moves = JSON.parse(
  readFileSync(join(here, "moves.json"), "utf8")
);

/** What a step moves, each from its old name to its new one: paths from the root, and entries. */
export interface Step {
  readonly n: number;
  readonly files: ReadonlyMap<string, string>;
  readonly folders: ReadonlyMap<string, string>;
  readonly entries: ReadonlyMap<string, string>;
}

const rowsOf = (
  table: Readonly<Record<string, Row>>,
  n: number
): Map<string, string> =>
  new Map(
    Object.entries(table)
      .filter(([, row]) => row.step === n)
      .map(([from, row]) => [from, row.to])
  );

export const stepOf = (n: number): Step => ({
  n,
  files: new Map([
    ...rowsOf(moves.files, n),
    ...rowsOf(moves.optional.files, n),
  ]),
  folders: rowsOf(moves.folders, n),
  entries: rowsOf(moves.entries, n),
});

/** The steps that have rows, in order. */
export const steps: readonly number[] = [
  ...new Set(
    [moves.files, moves.folders, moves.entries, moves.optional.files].flatMap(
      (table) => Object.values(table).map((row) => row.step)
    )
  ),
].toSorted((a, b) => a - b);

const within = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(`${folder}/`);

/** Where a path from the root is after the step: its own row, or its folder's. */
export const pathAfter = (step: Step, path: string): string => {
  const file = step.files.get(path);
  if (file !== undefined) {
    return file;
  }
  for (const [from, to] of step.folders) {
    if (within(path, from)) {
      return to + path.slice(from.length);
    }
  }
  return path;
};

const escape = (text: string): string =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** The package a path is in, as its folder from the root, such as "packages/three". */
export const packageOf = (path: string): string | undefined =>
  /^packages\/[^/]+(?=\/)/u.exec(path)?.[0];

/** The rewrites of a step that a text gets wherever it is, with how many of each it made. */
export interface Mentions {
  readonly text: string;
  readonly paths: number;
  readonly entries: number;
  readonly ambiguous: readonly string[];
}

/**
 * A text with the step's moved paths and entries named as they are after it. `home` is the
 * package the text is in, if any, and `has` says whether a path from the root is a file or a
 * folder before the step, which tells whose a path from a package's src/ is.
 */
export const rewriteMentions = (
  step: Step,
  text: string,
  home: string | undefined,
  has: (path: string) => boolean,
  entries = true
): Mentions => {
  let out = text;
  let paths = 0;
  const ambiguous: string[] = [];
  // A folder's built files move with it: src/net is dist/net.
  const built = [...step.folders].map(([from, to]): [string, string] => [
    from.replace("/src/", "/dist/"),
    to.replace("/src/", "/dist/"),
  ]);
  const folders = new Set([
    ...step.folders.keys(),
    ...built.map(([from]) => from),
  ]);
  const rows = [...step.files, ...step.folders, ...built];
  const ends = (row: string): string =>
    folders.has(row) ? String.raw`(?![\w.-])` : String.raw`(?!\w)`;
  // From the root first, so that what remains from a package's src/ is no root path's tail.
  for (const [from, to] of rows) {
    out = out.replaceAll(
      new RegExp(String.raw`(?<![\w.-])${escape(from)}${ends(from)}`, "gu"),
      () => {
        paths += 1;
        return to;
      }
    );
  }
  for (const [from, to] of rows) {
    const pkg = packageOf(from);
    if (pkg === undefined || packageOf(to) !== pkg) {
      continue;
    }
    const short = from.slice(pkg.length + 1);
    // Whose a path from src/ is: the package of the text when that package has it, or else
    // the one package that has it. A built path is the package's whose source has it.
    const source = short.replace(/^dist\//u, "src/");
    const holders = [...packagesByDir.values()].filter((one) =>
      has(`${one}/${source}`)
    );
    const whose =
      home !== undefined && holders.includes(home)
        ? home
        : holders.length === 1
          ? holders[0]
          : undefined;
    out = out.replaceAll(
      new RegExp(String.raw`(?<![\w.-])${escape(short)}${ends(from)}`, "gu"),
      (match: string, offset: number) => {
        // A path that names its package's folder before it, three/src/…, is that package's.
        const before = /(?:^|[^\w.-])([\w.-]+)\/$/u.exec(out.slice(0, offset));
        const owner = packagesByDir.get(before?.[1] ?? "") ?? whose;
        if (owner === undefined) {
          ambiguous.push(short);
          return match;
        }
        if (owner !== pkg) {
          return match;
        }
        paths += 1;
        return to.slice(pkg.length + 1);
      }
    );
  }
  let named = 0;
  if (entries) {
    const longest = [...step.entries].toSorted(
      ([a], [b]) => b.length - a.length
    );
    for (const [from, to] of longest) {
      out = out.replaceAll(entryPattern(from), () => {
        named += 1;
        return to;
      });
    }
  }
  return { text: out, paths, entries: named, ambiguous };
};

/** An entry named in text: not inside a longer name, and not the folder of a name it lacks. */
const entryPattern = (entry: string): RegExp =>
  new RegExp(String.raw`(?<![\w@-])${escape(entry)}(?![\w-])(?!/\w)`, "gu");

/** Each package's folder under packages/, by its folder name and by its package name. */
const manifests = readdirSync(join(root, "packages")).flatMap((dir) => {
  const file = join(root, "packages", dir, "package.json");
  if (!existsSync(file)) {
    return [];
  }
  const { name } = JSON.parse(readFileSync(file, "utf8")) as { name: string };
  return [{ dir, name }];
});
const packagesByDir = new Map(
  manifests.map(({ dir }) => [dir, `packages/${dir}`])
);

/** A string of a file that names another file: an import's, an export's, a glob's. */
export interface Specifier {
  readonly start: number;
  readonly end: number;
  readonly value: string;
  readonly glob: boolean;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;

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

const stringAt = (value: unknown, glob: boolean): Specifier[] => {
  const literal = field(value, "value");
  return field(value, "type") === "Literal" && typeof literal === "string"
    ? [
        {
          start: Number(field(value, "start")),
          end: Number(field(value, "end")),
          value: literal,
          glob,
        },
      ]
    : [];
};

const isImportMeta = (value: unknown): boolean =>
  field(value, "type") === "MetaProperty" &&
  field(field(value, "meta"), "name") === "import" &&
  field(field(value, "property"), "name") === "meta";

/** The strings of a module that name a file, with where each is in the text. */
export const specifiersOfModule = (
  file: string,
  text: string,
  offset = 0
): { readonly specifiers: Specifier[]; readonly errors: number } => {
  const { program, errors } = parseSync(file, text);
  const found: Specifier[] = [];
  const sources = new Set([
    "ImportDeclaration",
    "ExportAllDeclaration",
    "ExportNamedDeclaration",
    "ImportExpression",
    "TSImportType",
  ]);
  walk(program, (node) => {
    const callee = field(node, "callee");
    const args = field(node, "arguments");
    if (sources.has(node.type)) {
      found.push(...stringAt(field(node, "source"), false));
    } else if (
      // import.meta.glob(pattern) or import.meta.glob([patterns])
      node.type === "CallExpression" &&
      field(callee, "type") === "MemberExpression" &&
      isImportMeta(field(callee, "object")) &&
      field(field(callee, "property"), "name") === "glob" &&
      Array.isArray(args)
    ) {
      const [first] = args;
      const patterns: unknown =
        field(first, "type") === "ArrayExpression"
          ? field(first, "elements")
          : [first];
      for (const one of Array.isArray(patterns) ? patterns : []) {
        found.push(...stringAt(one, true));
      }
    } else if (
      // new URL(path, import.meta.url)
      node.type === "NewExpression" &&
      field(callee, "name") === "URL" &&
      Array.isArray(args) &&
      field(args[1], "type") === "MemberExpression" &&
      isImportMeta(field(args[1], "object")) &&
      field(field(args[1], "property"), "name") === "url"
    ) {
      found.push(...stringAt(args[0], false));
    }
  });
  return {
    specifiers: found.map((one) => ({
      ...one,
      start: one.start + offset,
      end: one.end + offset,
    })),
    errors: errors.length,
  };
};

const modules = /\.(?:ts|tsx|mts|mjs|js)$/u;

/** The strings of a tracked file that name a file: a module's, an Astro file's frontmatter, MDX's imports. */
const specifiersOf = (
  file: string,
  text: string
): { readonly specifiers: Specifier[]; readonly errors: number } => {
  if (modules.test(file)) {
    return specifiersOfModule(file, text);
  }
  if (file.endsWith(".astro")) {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
    return front?.[1] === undefined
      ? { specifiers: [], errors: 0 }
      : specifiersOfModule(
          `${file}.ts`,
          front[1],
          front.index + front[0].indexOf(front[1])
        );
  }
  if (file.endsWith(".mdx")) {
    const specifiers = [
      ...text.matchAll(
        /^(?:import|export)\s[^\n]*?\bfrom\s+(["'][^"'\n]+["'])/gmu
      ),
    ].map((match) => {
      const [whole, literal = ""] = match;
      const start = match.index + whole.length - literal.length;
      return {
        start,
        end: start + literal.length,
        value: literal.slice(1, -1),
        glob: false,
      };
    });
    return { specifiers, errors: 0 };
  }
  return { specifiers: [], errors: 0 };
};

/** The tree as git has it: each tracked file, and each folder that holds one. */
export interface Tree {
  readonly files: ReadonlySet<string>;
  readonly folders: ReadonlySet<string>;
}

export const treeOf = (files: Iterable<string>): Tree => {
  const all = new Set(files);
  const folders = new Set<string>();
  for (const file of all) {
    for (let dir = dirname(file); dir !== "."; dir = dirname(dir)) {
      folders.add(dir);
    }
  }
  return { files: all, folders };
};

const git = (...args: string[]): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" });

const tracked = (): Tree =>
  treeOf(git("ls-files", "-z").split("\0").filter(Boolean));

/** The path from a folder to a path, as an import writes it: ./x or ../x. */
const relativeFrom = (dir: string, to: string): string => {
  const path = relative(dir, to);
  return path === ""
    ? "."
    : path === ".." || path.startsWith("../")
      ? path
      : `./${path}`;
};

type Resolved =
  | { readonly kind: "file" | "bare" | "index"; readonly target: string }
  | { readonly kind: "folder"; readonly target: string }
  | { readonly kind: "none" };

const resolveIn = (tree: Tree, base: string): Resolved =>
  tree.files.has(base)
    ? { kind: "file", target: base }
    : tree.files.has(`${base}.ts`)
      ? { kind: "bare", target: `${base}.ts` }
      : tree.files.has(`${base}/index.ts`)
        ? { kind: "index", target: `${base}/index.ts` }
        : tree.folders.has(base) || base === "."
          ? { kind: "folder", target: base }
          : { kind: "none" };

const isRelative = (value: string): boolean =>
  value === "." ||
  value === ".." ||
  value.startsWith("./") ||
  value.startsWith("../");

/** A specifier as the step leaves it, or undefined when it doesn't change. */
const specifierAfter = (
  step: Step,
  tree: Tree,
  file: string,
  specifier: Specifier,
  unresolved: string[]
): string | undefined => {
  const after = pathAfter(step, file);
  if (specifier.glob) {
    const pattern = specifier.value;
    const star = pattern.search(/[*?{[]/u);
    const cut = pattern.lastIndexOf("/", star === -1 ? pattern.length : star);
    if (cut === -1 || !isRelative(pattern)) {
      return undefined;
    }
    const base = normalize(join(dirname(file), pattern.slice(0, cut)));
    const moved = pathAfter(step, base);
    return moved === base && after === file
      ? undefined
      : `${relativeFrom(dirname(after), moved)}${pattern.slice(cut)}`;
  }
  const mark = specifier.value.indexOf("?");
  const [path, query] =
    mark === -1
      ? [specifier.value, ""]
      : [specifier.value.slice(0, mark), specifier.value.slice(mark)];
  if (!isRelative(path)) {
    return undefined;
  }
  const base = normalize(join(dirname(file), path)).replace(/\/$/u, "");
  const resolved = resolveIn(tree, base);
  if (resolved.kind === "none") {
    if (after !== file || pathAfter(step, base) !== base) {
      unresolved.push(`${file}: ${specifier.value}`);
    }
    return undefined;
  }
  const target = pathAfter(step, resolved.target);
  if (target === resolved.target && after === file) {
    return undefined;
  }
  const to =
    resolved.kind === "bare"
      ? target.replace(/\.ts$/u, "")
      : resolved.kind === "index" && basename(target) === "index.ts"
        ? dirname(target)
        : target;
  const written = relativeFrom(dirname(after), to);
  return written === path ? undefined : written + query;
};

/** Rewrites each string of a file at its place, given what each becomes. */
const splice = (
  text: string,
  edits: readonly { start: number; end: number; text: string }[]
): string =>
  edits
    .toSorted((a, b) => b.start - a.start)
    .reduce(
      (out, edit) => out.slice(0, edit.start) + edit.text + out.slice(edit.end),
      text
    );

const quoted = (raw: string, value: string): string => {
  const quote = raw[0] ?? '"';
  return `${quote}${value}${quote}`;
};

const globToRegExp = (glob: string): RegExp =>
  new RegExp(
    `^${glob
      .split("**/")
      .map((part) => part.split("*").map(escape).join("[^/]*"))
      .join("(?:.*/)?")}$`,
    "u"
  );
const skipped = moves.skip.files.map(globToRegExp);
const isSkipped = (file: string): boolean =>
  file.startsWith(own) || skipped.some((pattern) => pattern.test(file));

/** The address of an entry's page on the site: /reference/<package's folder>/<subpath>. */
const addressOf = (entry: string): string | undefined => {
  const manifest = manifests
    .toSorted((a, b) => b.name.length - a.name.length)
    .find(({ name }) => entry.startsWith(`${name}/`));
  return manifest === undefined
    ? undefined
    : `/reference/${manifest.dir}/${entry.slice(manifest.name.length + 1)}`;
};

/** The site's table of moved addresses: its values rewritten, and a row for each moved entry. */
const redirectsAfter = (
  step: Step,
  text: string
): {
  readonly text: string;
  readonly rows: number;
  readonly values: number;
} => {
  const { program } = parseSync("moved.ts", text);
  let table: Node | undefined;
  walk(program, (node) => {
    if (
      node.type === "VariableDeclarator" &&
      field(field(node, "id"), "name") === "MOVED"
    ) {
      let init: unknown = field(node, "init");
      while (field(init, "expression") !== undefined) {
        init = field(init, "expression");
      }
      table = isNode(init) && init.type === "ObjectExpression" ? init : table;
    }
  });
  if (table === undefined) {
    throw new Error(`${moves.redirects.file} has no MOVED table`);
  }
  const properties = (field(table, "properties") as unknown[]).filter(
    (one) => field(one, "type") === "Property"
  );
  const keys = new Set(
    properties.map((one) => String(field(field(one, "key"), "value")))
  );
  const edits: { start: number; end: number; text: string }[] = [];
  let values = 0;
  for (const property of properties) {
    for (const value of stringAt(field(property, "value"), false)) {
      const after = rewriteMentions(step, value.value, undefined, () => false);
      if (after.text !== value.value) {
        values += after.entries;
        edits.push({
          start: value.start,
          end: value.end,
          text: quoted(text.slice(value.start, value.end), after.text),
        });
      }
    }
  }
  const added = [...step.entries].flatMap(([from, to]) => {
    const [old, now] = [addressOf(from), addressOf(to)];
    return old === undefined || now === undefined || keys.has(old)
      ? []
      : [`  ${JSON.stringify(old)}: ${JSON.stringify(now)},\n`];
  });
  if (added.length > 0) {
    const close = Number(field(table, "end")) - 1;
    const last = properties.at(-1);
    const comma =
      last !== undefined &&
      !/^\s*,/u.test(text.slice(Number(field(last, "end")), close))
        ? [
            {
              start: Number(field(last, "end")),
              end: Number(field(last, "end")),
              text: ",",
            },
          ]
        : [];
    edits.push(...comma, {
      start: close,
      end: close,
      text: `  // Moved by tooling/layout/move.ts, step ${String(step.n)}.\n${added.join("")}`,
    });
  }
  return { text: splice(text, edits), rows: added.length, values };
};

interface Export {
  readonly source: string;
  readonly types?: string;
  readonly default?: string;
}

/** A package.json with each entry's key, `types` and `default` following its moved `source`. */
const manifestAfter = (
  step: Step,
  file: string,
  text: string
): { readonly text: string; readonly entries: number } => {
  const manifest = JSON.parse(text) as { exports?: Record<string, Export> };
  const pkg = dirname(file);
  let entries = 0;
  const rows = Object.entries(manifest.exports ?? {}).map(
    ([key, target]): [string, Export] => {
      const source = join(pkg, target.source);
      const moved = pathAfter(step, source);
      if (moved === source) {
        return [key, target];
      }
      entries += 1;
      const inner = relative(pkg, moved)
        .replace(/^src\//u, "")
        .replace(/\.ts$/u, "");
      const subpath =
        inner === "index" ? "." : `./${inner.replace(/\/index$/u, "")}`;
      return [
        subpath,
        {
          ...target,
          source: `./${relative(pkg, moved)}`,
          types: `./dist/${inner}.d.ts`,
          default: `./dist/${inner}.js`,
        },
      ];
    }
  );
  if (entries === 0) {
    return { text, entries };
  }
  const [main, rest] = [
    rows.filter(([key]) => key === "."),
    rows
      .filter(([key]) => key !== ".")
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ];
  manifest.exports = Object.fromEntries([...main, ...rest]);
  return { text: `${JSON.stringify(manifest, null, 2)}\n`, entries };
};

/** What a step does to the tree, computed before anything moves. */
export interface Plan {
  readonly moves: readonly (readonly [string, string])[];
  readonly folderMoves: readonly (readonly [string, string])[];
  readonly writes: ReadonlyMap<string, string>;
  readonly counts: {
    specifiers: number;
    paths: number;
    entries: number;
    subpaths: number;
    redirects: number;
    exports: number;
  };
  readonly refusals: readonly string[];
}

/** Whether a folder on disk holds an entry of exactly this name: readdirSync keeps case. */
const holds = (dir: string, name: string): boolean =>
  existsSync(join(root, dir)) && readdirSync(join(root, dir)).includes(name);

export const planOf = (step: Step, tree: Tree): Plan | "done" => {
  const refusals: string[] = [];
  const moved: [string, string][] = [];
  const folderMoves: [string, string][] = [];
  const lower = new Map(
    [...tree.files, ...tree.folders].map((one) => [one.toLowerCase(), one])
  );
  const taken = (from: string, to: string): boolean => {
    const other = lower.get(to.toLowerCase());
    return (
      (other !== undefined && other !== from && !within(other, from)) ||
      (from.toLowerCase() !== to.toLowerCase() &&
        holds(dirname(to), basename(to)))
    );
  };
  // A folder on the new path that is on disk in another case would take the file in.
  const caseOfFolders = (to: string): void => {
    for (let dir = dirname(to); dir !== "."; dir = dirname(dir)) {
      const parent = dirname(dir);
      const name = basename(dir);
      const other = existsSync(join(root, parent))
        ? readdirSync(join(root, parent), { withFileTypes: true }).find(
            (one) =>
              one.isDirectory() &&
              one.name !== name &&
              one.name.toLowerCase() === name.toLowerCase()
          )
        : undefined;
      if (other !== undefined) {
        refusals.push(
          `${to}: ${join(parent, other.name)} is on disk where ${dir} goes`
        );
      }
    }
  };
  for (const [from, to] of step.files) {
    if (tree.files.has(from)) {
      if (taken(from, to)) {
        refusals.push(`${from}: ${to} exists already`);
      }
      caseOfFolders(to);
      moved.push([from, to]);
    } else if (!tree.files.has(to)) {
      refusals.push(`${from}: neither it nor ${to} is tracked`);
    }
  }
  for (const [from, to] of step.folders) {
    const files = [...tree.files].filter((file) => within(file, from));
    if (files.length > 0) {
      if (taken(from, to)) {
        refusals.push(`${from}: ${to} exists already`);
      }
      folderMoves.push([from, to]);
      moved.push(
        ...files.map((file): [string, string] => [
          file,
          to + file.slice(from.length),
        ])
      );
    } else if (![...tree.files].some((file) => within(file, to))) {
      refusals.push(`${from}: neither it nor ${to} holds a tracked file`);
    }
  }
  if (moved.length === 0 && refusals.length === 0) {
    return "done";
  }
  const has = (path: string): boolean =>
    tree.files.has(path) || tree.folders.has(path);
  const counts = {
    specifiers: 0,
    paths: 0,
    entries: 0,
    subpaths: 0,
    redirects: 0,
    exports: 0,
  };
  const writes = new Map<string, string>();
  const unresolved: string[] = [];
  const subpathFiles = new Set(moves.subpathLiterals.files);
  const subpaths = [...step.entries]
    .map(([from, to]) => [
      from.replace(/^arcadekit\//u, ""),
      to.replace(/^arcadekit\//u, ""),
    ])
    .toSorted(([a = ""], [b = ""]) => b.length - a.length);
  if (step.entries.size > 0 && !tree.files.has(moves.redirects.file)) {
    refusals.push(
      `${moves.redirects.file} is missing: the site's table of moved addresses must land before an entry moves`
    );
  }
  for (const file of tree.files) {
    if (isSkipped(file)) {
      continue;
    }
    const bytes = readFileSync(join(root, file));
    if (bytes.subarray(0, 8000).includes(0)) {
      continue;
    }
    const text = bytes.toString("utf8");
    for (const [, to] of step.entries) {
      if (entryPattern(to).test(text)) {
        refusals.push(
          `${file} names ${to} already, before this step gives it that name`
        );
      }
    }
    let out = text;
    if (/^packages\/[^/]+\/package\.json$/u.test(file)) {
      const manifest = manifestAfter(step, file, text);
      counts.exports += manifest.entries;
      out = manifest.text;
    } else {
      const { specifiers, errors } = specifiersOf(file, text);
      if (errors > 0) {
        refusals.push(`${file}: oxc-parser could not parse it`);
      }
      const edits = specifiers.flatMap((specifier) => {
        const written = specifierAfter(step, tree, file, specifier, unresolved);
        return written === undefined
          ? []
          : [
              {
                start: specifier.start,
                end: specifier.end,
                text: quoted(
                  text.slice(specifier.start, specifier.end),
                  written
                ),
              },
            ];
      });
      counts.specifiers += edits.length;
      out = splice(text, edits);
      const redirects = file === moves.redirects.file;
      const mentions = rewriteMentions(
        step,
        out,
        packageOf(file),
        has,
        !redirects
      );
      counts.paths += mentions.paths;
      counts.entries += mentions.entries;
      refusals.push(
        ...mentions.ambiguous.map(
          (path) =>
            `${file}: ${path} is in more than one package, so it is not rewritten`
        )
      );
      out = mentions.text;
      if (redirects) {
        const table = redirectsAfter(step, out);
        counts.redirects += table.rows;
        counts.entries += table.values;
        out = table.text;
      }
      if (subpathFiles.has(file)) {
        for (const [from = "", to = ""] of subpaths) {
          out = out.replaceAll(
            new RegExp(`(["'\`])(\\./)?${escape(from)}\\1`, "gu"),
            (_match: string, quote: string, dot: string | undefined) => {
              counts.subpaths += 1;
              return `${quote}${dot ?? ""}${to}${quote}`;
            }
          );
        }
      }
    }
    const after = pathAfter(step, file);
    if (out !== text || after !== file) {
      writes.set(after, out);
    }
  }
  refusals.push(
    ...unresolved.map((one) => `${one}: resolves to no tracked file`)
  );
  return { moves: moved, folderMoves, writes, counts, refusals };
};

/** git mv, through a name of its own when only the case changes, which a case-insensitive disk needs. */
const gitMove = (from: string, to: string): void => {
  mkdirSync(join(root, dirname(to)), { recursive: true });
  if (from.toLowerCase() === to.toLowerCase()) {
    git("mv", from, `${from}.moving`);
    git("mv", `${from}.moving`, to);
  } else {
    git("mv", from, to);
  }
};

/** Removes the folders a move emptied, from the deepest up. */
const removeEmptied = (paths: readonly string[]): void => {
  const dirs = new Set<string>();
  for (const path of paths) {
    for (let dir = dirname(path); dir !== "."; dir = dirname(dir)) {
      dirs.add(dir);
    }
  }
  for (const dir of [...dirs].toSorted((a, b) => b.length - a.length)) {
    const full = join(root, dir);
    if (existsSync(full) && readdirSync(full).length === 0) {
      rmdirSync(full);
    }
  }
};

/** An import statement however it is wrapped: no whitespace, and no comma before a brace. */
export const importKey = (statement: string): string =>
  statement.replaceAll(/\s+/gu, "").replaceAll(",}", "}");

/** The import statements of a module's text, in order. */
const importsOf = (file: string, text: string): string[] => {
  const { program } = parseSync(file, text);
  return program.body
    .filter(
      (one) =>
        one.type === "ImportDeclaration" ||
        ((one.type === "ExportNamedDeclaration" ||
          one.type === "ExportAllDeclaration") &&
          one.source !== null)
    )
    .map((one) => importKey(text.slice(one.start, one.end)));
};

export const apply = (step: Step, plan: Plan): void => {
  for (const [from, to] of plan.folderMoves) {
    gitMove(from, to);
  }
  const folderMoved = (from: string): boolean =>
    plan.folderMoves.some(([folder]) => within(from, folder));
  for (const [from, to] of plan.moves) {
    if (!folderMoved(from)) {
      gitMove(from, to);
    }
  }
  removeEmptied(plan.moves.map(([from]) => from));
  for (const [file, text] of plan.writes) {
    writeFileSync(join(root, file), text);
  }
  const written = [...plan.writes.keys()];
  const before = new Map(
    written
      .filter((file) => modules.test(file))
      .map((file) => [file, importsOf(file, plan.writes.get(file) ?? "")])
  );
  if (written.length > 0) {
    execFileSync(
      join(root, "node_modules/.bin/oxfmt"),
      ["--no-error-on-unmatched-pattern", ...written],
      { cwd: root, stdio: "ignore" }
    );
  }
  const reordered = written.filter((file) => {
    const old = before.get(file);
    if (old === undefined) {
      return false;
    }
    const now = importsOf(file, readFileSync(join(root, file), "utf8"));
    return now.join("\n") !== old.join("\n");
  });
  const formatted = written.filter(
    (file) => readFileSync(join(root, file), "utf8") !== plan.writes.get(file)
  );
  git("add", "--", ...written);
  const { counts } = plan;
  console.log(
    `step ${String(step.n)}: moved ${String(plan.moves.length)} files`
  );
  for (const [from, to] of plan.moves) {
    console.log(`  ${from} -> ${to}`);
  }
  console.log(
    `  rewrote ${String(counts.specifiers)} import specifiers, ${String(counts.paths)} path mentions, ${String(counts.entries)} entry mentions, ${String(counts.subpaths)} subpath strings; ${String(counts.redirects)} redirect rows added; ${String(counts.exports)} exports recomputed; ${String(written.length)} files written`
  );
  console.log(`  oxfmt changed ${String(formatted.length)} of them`);
  for (const file of reordered) {
    console.log(`  imports reordered: ${file}`);
  }
};

const usage = (): never => {
  console.error(
    "usage: node tooling/layout/move.ts --step <n> | --through <n> [--dry-run]"
  );
  process.exit(2);
};

const main = (args: readonly string[]): number => {
  const [flag, value] = args;
  const n = Number(value);
  if ((flag !== "--step" && flag !== "--through") || !Number.isInteger(n)) {
    return usage();
  }
  const dry = args.includes("--dry-run");
  if (!dry && git("status", "--porcelain").trim() !== "") {
    console.error(
      "The tree has changes: commit or undo them first (git checkout -- . && git clean -fd)."
    );
    return 1;
  }
  const todo = flag === "--step" ? [n] : steps.filter((one) => one <= n);
  for (const one of todo) {
    const step = stepOf(one);
    const plan = planOf(step, tracked());
    if (plan === "done") {
      console.log(`step ${String(one)}: nothing to do`);
      continue;
    }
    if (plan.refusals.length > 0) {
      console.error(`step ${String(one)}: refused, and none of it moved:`);
      for (const refusal of plan.refusals) {
        console.error(`  ${refusal}`);
      }
      return 1;
    }
    if (dry) {
      console.log(
        `step ${String(one)}: would move ${String(plan.moves.length)} files and write ${String(plan.writes.size)}: ${JSON.stringify(plan.counts)}`
      );
      for (const [from, to] of plan.moves) {
        console.log(`  ${from} -> ${to}`);
      }
      for (const file of plan.writes.keys()) {
        console.log(`  writes ${file}`);
      }
      if (todo.length > 1) {
        console.log("  (a dry run stops at the first step it would change)");
        return 0;
      }
      continue;
    }
    apply(step, plan);
  }
  return 0;
};

if (import.meta.main) {
  process.exitCode = main(process.argv.slice(2));
}
