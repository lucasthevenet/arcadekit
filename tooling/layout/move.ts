// Moves the packages' source files to where a file of rows says, and rewrites what names them,
// so a step of a move is the output of one command:
//
//   node tooling/layout/move.ts --moves <file> --step <n>      the rows of one step
//   node tooling/layout/move.ts --moves <file> --through <n>   each step up to n, in turn
//   node tooling/layout/move.ts --moves <file> --step <n> --dry-run
//
// The file of rows is JSON, as `Moves` below says. The rows of steps 4 to 13 of the layout were
// tooling/layout/moves.json until step 14 removed it. `git log --diff-filter=D -- <that path>`
// finds the commit, and `git show <commit>^:<that path>` gives the rows, which replay a step onto
// a branch from before it.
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
//   An import that the step leaves between two packages names its target's entry, as
//   arcadekit/App, since a package reaches another by its entries; a test reaches another
//   package's test files by their path, and one that reaches a source that is no entry is
//   refused.
// - Each mention of a moved file's or folder's path, from the repository root, or from its
//   package (src/…) when the mentioning file is in that package or only one package has it. A
//   file that leaves its package is named from the root, but in its new package.
// - Each mention of a moved entry, such as arcadekit/net/Session, longest first, and the address
//   of its page on the site, /reference/arcadekit/net/Session, which is its package's folder and
//   its subpath; in the files `subpathLiterals` lists, a quoted subpath too, "net/Session" or
//   "./net", and a template literal that goes on from one, `./net/${name}`, for an entry that
//   stays in arcadekit.
// - Each package.json's `exports`, from the moved `source` of each entry: an entry whose source
//   goes to another package leaves the manifest of its old one for its new one's, which must have
//   a row in `entries` from its old name to its new one.
// It writes no redirect for an entry's page on the site: the old address of a moved entry's
// page stops working.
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

/**
 * A file of rows: each file's, folder's and entry's old name, its new name and the step that moves
 * it, with paths from the root and entries as a program imports them (arcadekit/net/Session).
 * `optional` holds more rows of files. `subpathLiterals` lists the files where an entry is also
 * written as a quoted subpath, "net/Session", and `skip` the globs of files never rewritten.
 */
export interface Moves {
  readonly files: Readonly<Record<string, Row>>;
  readonly folders: Readonly<Record<string, Row>>;
  readonly entries: Readonly<Record<string, Row>>;
  readonly optional?: { readonly files: Readonly<Record<string, Row>> };
  readonly subpathLiterals: { readonly files: readonly string[] };
  readonly skip: { readonly files: readonly string[] };
}

/** The rows a file of them holds. */
export const movesFrom = (file: string): Moves =>
  JSON.parse(readFileSync(file, "utf8"));

/** What a step moves, each from its old name to its new one: paths from the root, and entries. */
export interface Step {
  readonly n: number;
  readonly files: ReadonlyMap<string, string>;
  readonly folders: ReadonlyMap<string, string>;
  readonly entries: ReadonlyMap<string, string>;
  /** The files where an entry is also a quoted subpath. */
  readonly subpathFiles: ReadonlySet<string>;
  /** The files never rewritten. */
  readonly skip: readonly RegExp[];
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

export const stepOf = (moves: Moves, n: number): Step => ({
  n,
  files: new Map([
    ...rowsOf(moves.files, n),
    ...rowsOf(moves.optional?.files ?? {}, n),
  ]),
  folders: rowsOf(moves.folders, n),
  entries: rowsOf(moves.entries, n),
  subpathFiles: new Set(moves.subpathLiterals.files),
  skip: moves.skip.files.map(globToRegExp),
});

/** The steps that have rows, in order. */
const stepsOf = (moves: Moves): readonly number[] =>
  [
    ...new Set(
      [
        moves.files,
        moves.folders,
        moves.entries,
        moves.optional?.files ?? {},
      ].flatMap((table) => Object.values(table).map((row) => row.step))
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

export const escape = (text: string): string =>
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
 * folder before the step, which tells whose a path from a package's src/ is. `homeAfter` is the
 * package the text is in after the step, when the step moves it to another.
 */
export const rewriteMentions = (
  step: Step,
  text: string,
  home: string | undefined,
  has: (path: string) => boolean,
  homeAfter: string | undefined = home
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
    if (pkg === undefined) {
      continue;
    }
    // A path that stays in its package is named from it; one that leaves is named from the
    // root, unless the text goes to the same package.
    const destination = packageOf(to);
    const written =
      destination === pkg ||
      (destination !== undefined && destination === homeAfter)
        ? to.slice((destination ?? pkg).length + 1)
        : to;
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
        return written;
      }
    );
  }
  let named = 0;
  const longest = [...step.entries].toSorted(([a], [b]) => b.length - a.length);
  // The address of an entry's page first, which is no entry's name once it leaves arcadekit.
  for (const [from, to] of longest) {
    const [page, pageAfter] = [pageOf(from), pageOf(to)];
    if (page !== undefined && pageAfter !== undefined) {
      out = out.replaceAll(
        new RegExp(String.raw`${escape(page)}(?![\w-])(?!/\w)`, "gu"),
        () => {
          named += 1;
          return pageAfter;
        }
      );
    }
  }
  for (const [from, to] of longest) {
    out = out.replaceAll(entryPattern(from), () => {
      named += 1;
      return to;
    });
  }
  return { text: out, paths, entries: named, ambiguous };
};

/** An entry named in text: not inside a longer name, and not the folder of a name it lacks. */
const entryPattern = (entry: string): RegExp =>
  new RegExp(String.raw`(?<![\w@-])${escape(entry)}(?![\w-])(?!/\w)`, "gu");

/** Each package's folder under packages/, by its folder name. */
const packagesByDir = new Map(
  readdirSync(join(root, "packages"))
    .filter((dir) => existsSync(join(root, "packages", dir, "package.json")))
    .map((dir) => [dir, `packages/${dir}`])
);

/** Each package's name on npm, by its folder from the root: "@arcadekit/three" by "packages/three". */
const namesByPackage = new Map(
  [...packagesByDir.values()].map((pkg) => {
    const manifest = JSON.parse(
      readFileSync(join(root, pkg, "package.json"), "utf8")
    ) as { readonly name: string };
    return [pkg, manifest.name];
  })
);

/** The package an entry is of, and its subpath there: "/Session" of @arcadekit/net/Session. */
const packageOfEntry = (
  entry: string
): { readonly pkg: string; readonly subpath: string } | undefined => {
  const [found] = [...namesByPackage]
    .filter(([, name]) => entry === name || entry.startsWith(`${name}/`))
    .toSorted(([, a], [, b]) => b.length - a.length);
  return found === undefined
    ? undefined
    : { pkg: found[0], subpath: entry.slice(found[1].length) };
};

/** The address of an entry's page on the site: its package's folder, then its subpath. */
const pageOf = (entry: string): string | undefined => {
  const found = packageOfEntry(entry);
  return found === undefined
    ? undefined
    : `/reference/${basename(found.pkg)}${found.subpath}`;
};

/** A string of a file that names another file: an import's, an export's, a glob's. */
export interface Specifier {
  readonly start: number;
  readonly end: number;
  readonly value: string;
  readonly glob: boolean;
  /** Whether it is the path of a `new URL(…, import.meta.url)`, which names a file, not a module. */
  readonly url?: boolean;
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
      found.push(
        ...stringAt(args[0], false).map((one) => ({ ...one, url: true }))
      );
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

/**
 * A specifier as the step leaves it, or undefined when it doesn't change. `entries` gives each
 * entry after the step by its source's path, for an import the step leaves between two packages.
 */
const specifierAfter = (
  step: Step,
  tree: Tree,
  file: string,
  specifier: Specifier,
  unresolved: string[],
  entries: ReadonlyMap<string, string>,
  refused: string[]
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
  // A module of another package is reached by its entry, and a test reaches another package's
  // test files by their path.
  const theirs = packageOf(target);
  if (!specifier.url && theirs !== undefined && theirs !== packageOf(after)) {
    const entry = entries.get(target);
    if (entry !== undefined) {
      return entry;
    }
    if (target.startsWith(`${theirs}/src/`)) {
      refused.push(
        `${file}: ${specifier.value} is ${target}, a file of another package that is no entry`
      );
      return undefined;
    }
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
const isSkipped = (step: Step, file: string): boolean =>
  file.startsWith(own) || step.skip.some((pattern) => pattern.test(file));

interface Export {
  readonly source: string;
  readonly types?: string;
  readonly default?: string;
}

type Manifest = { exports?: Record<string, Export> };

/** An entry of a package whose source is at `moved`, a path from the root: its subpath and its target. */
const exportAt = (
  pkg: string,
  moved: string,
  target: Export
): [string, Export] => {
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
};

/** An entry as a program imports it, from its package's name and its subpath: arcadekit/App. */
const entryName = (pkg: string, subpath: string): string =>
  `${namesByPackage.get(pkg) ?? pkg}${subpath === "." ? "" : subpath.slice(1)}`;

/** What the step does to the packages' entries, from their manifests before it. */
interface Entries {
  /** Each entry after the step, by its source's path from the root. */
  readonly byPath: ReadonlyMap<string, string>;
  /** The entries a package's manifest gains from another's, by the package's folder. */
  readonly arriving: ReadonlyMap<string, readonly [string, Export][]>;
}

const entriesAfter = (step: Step, refusals: string[]): Entries => {
  const byPath = new Map<string, string>();
  const arriving = new Map<string, [string, Export][]>();
  for (const pkg of namesByPackage.keys()) {
    const manifest = JSON.parse(
      readFileSync(join(root, pkg, "package.json"), "utf8")
    ) as Manifest;
    for (const [key, target] of Object.entries(manifest.exports ?? {})) {
      const source = join(pkg, target.source);
      const moved = pathAfter(step, source);
      const home = packageOf(moved) ?? pkg;
      const [subpath, exported] =
        moved === source ? [key, target] : exportAt(home, moved, target);
      const name = entryName(home, subpath);
      byPath.set(moved, name);
      if (home !== pkg) {
        arriving.set(home, [
          ...(arriving.get(home) ?? []),
          [subpath, exported],
        ]);
        const old = entryName(pkg, key);
        if (step.entries.get(old) !== name) {
          refusals.push(
            `${old}: its source goes to ${home}, so it needs a row in entries to ${name}`
          );
        }
      }
    }
  }
  return { byPath, arriving };
};

/**
 * A package.json with each entry's key, `types` and `default` following its moved `source`: an
 * entry whose source leaves the package leaves its manifest, and `arriving` are the entries whose
 * source comes to it from another.
 */
const manifestAfter = (
  step: Step,
  file: string,
  text: string,
  arriving: readonly [string, Export][] = []
): { readonly text: string; readonly entries: number } => {
  const manifest = JSON.parse(text) as Manifest;
  const pkg = dirname(file);
  let entries = arriving.length;
  const rows = Object.entries(manifest.exports ?? {}).flatMap(
    ([key, target]): [string, Export][] => {
      const source = join(pkg, target.source);
      const moved = pathAfter(step, source);
      if (moved === source) {
        return [[key, target]];
      }
      entries += 1;
      return packageOf(moved) === pkg ? [exportAt(pkg, moved, target)] : [];
    }
  );
  rows.push(...arriving);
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
    exports: 0,
  };
  const writes = new Map<string, string>();
  const unresolved: string[] = [];
  const entries = entriesAfter(step, refusals);
  // A quoted subpath is arcadekit's: an entry that goes to another package has none.
  const subpaths = [...step.entries]
    .filter(
      ([from, to]) =>
        from.startsWith("arcadekit/") && to.startsWith("arcadekit/")
    )
    .map(([from, to]) => [
      from.replace(/^arcadekit\//u, ""),
      to.replace(/^arcadekit\//u, ""),
    ])
    .toSorted(([a = ""], [b = ""]) => b.length - a.length);
  for (const file of tree.files) {
    if (isSkipped(step, file)) {
      continue;
    }
    const bytes = readFileSync(join(root, file));
    if (bytes.subarray(0, 8000).includes(0)) {
      continue;
    }
    const text = bytes.toString("utf8");
    for (const [, to] of step.entries) {
      // A package's own manifest names it: an entry may go to a package made for it.
      const own = `${packageOfEntry(to)?.pkg ?? ""}/package.json`;
      if (file !== own && entryPattern(to).test(text)) {
        refusals.push(
          `${file} names ${to} already, before this step gives it that name`
        );
      }
    }
    let out = text;
    if (/^packages\/[^/]+\/package\.json$/u.test(file)) {
      const manifest = manifestAfter(
        step,
        file,
        text,
        entries.arriving.get(dirname(file))
      );
      counts.exports += manifest.entries;
      out = manifest.text;
    } else {
      const { specifiers, errors } = specifiersOf(file, text);
      if (errors > 0) {
        refusals.push(`${file}: oxc-parser could not parse it`);
      }
      const edits = specifiers.flatMap((specifier) => {
        const written = specifierAfter(
          step,
          tree,
          file,
          specifier,
          unresolved,
          entries.byPath,
          refusals
        );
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
      const mentions = rewriteMentions(
        step,
        out,
        packageOf(file),
        has,
        packageOf(pathAfter(step, file))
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
      if (step.subpathFiles.has(file)) {
        for (const [from = "", to = ""] of subpaths) {
          out = out.replaceAll(
            new RegExp(`(["'\`])(\\./)?${escape(from)}\\1`, "gu"),
            (_match: string, quote: string, dot: string | undefined) => {
              counts.subpaths += 1;
              return `${quote}${dot ?? ""}${to}${quote}`;
            }
          );
          // A template literal that goes on from the subpath: `./net/${name}`.
          out = out.replaceAll(
            new RegExp(`\`(\\./)?${escape(from)}/\\$\\{`, "gu"),
            (_match: string, dot: string | undefined) => {
              counts.subpaths += 1;
              return `\`${dot ?? ""}${to}/\${`;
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
    `  rewrote ${String(counts.specifiers)} import specifiers, ${String(counts.paths)} path mentions, ${String(counts.entries)} entry mentions, ${String(counts.subpaths)} subpath strings; ${String(counts.exports)} exports recomputed; ${String(written.length)} files written`
  );
  console.log(`  oxfmt changed ${String(formatted.length)} of them`);
  for (const file of reordered) {
    console.log(`  imports reordered: ${file}`);
  }
};

/** The value after a flag: `--step 13` gives "13". */
export const option = (
  args: readonly string[],
  flag: string
): string | undefined => {
  const at = args.indexOf(flag);
  return at === -1 ? undefined : args[at + 1];
};

/** The rows of `--moves <file>`, or undefined once it has said what to pass. */
export const movesOption = (args: readonly string[]): Moves | undefined => {
  const file = option(args, "--moves");
  if (file === undefined) {
    console.error(
      "Pass the rows to move as --moves <file>: a JSON file of files, folders and entries, each with its new name and its step, as Moves in tooling/layout/move.ts says."
    );
    return undefined;
  }
  return movesFrom(file);
};

const usage = (): never => {
  console.error(
    "usage: node tooling/layout/move.ts --moves <file> --step <n> | --through <n> [--dry-run]"
  );
  process.exit(2);
};

const main = (args: readonly string[]): number => {
  const moves = movesOption(args);
  if (moves === undefined) {
    return 2;
  }
  const through = option(args, "--through");
  const value = option(args, "--step") ?? through;
  const n = Number(value);
  if (value === undefined || !Number.isInteger(n)) {
    return usage();
  }
  const dry = args.includes("--dry-run");
  if (!dry && git("status", "--porcelain").trim() !== "") {
    console.error(
      "The tree has changes: commit or undo them first (git checkout -- . && git clean -fd)."
    );
    return 1;
  }
  const todo =
    through === undefined ? [n] : stepsOf(moves).filter((one) => one <= n);
  for (const one of todo) {
    const step = stepOf(moves, one);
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
