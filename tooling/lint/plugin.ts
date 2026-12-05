// The Oxlint plugin `arcadekit`: the rules of what a file of a published package may import,
// contain or export. oxlint.config.ts turns them on for packages/*/src, no-outside-state and
// no-empty-payload for the benchmarks and examples/ too, entry-imports for examples/, and
// no-run-in-tests, no-dropped-exit and no-empty-payload for the tests of both. no-dropped-fiber
// is on for examples/ alone, and website/scripts/check-snippets.mjs turns it on for the code
// of the site's pages.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import {
  basename,
  dirname,
  join,
  relative,
  resolve as resolvePath,
} from "node:path";

import { parseSync, visitorKeys } from "oxc-parser";
import type {
  ArrowFunctionExpression,
  BindingIdentifier,
  ClassElement,
  ExportAllDeclaration,
  ExportDefaultDeclaration,
  ExportNamedDeclaration,
  ExportSpecifier,
  Function,
  Node,
  ParamPattern,
  Program,
} from "oxc-parser";
import type { RuleTester } from "oxlint/plugins-dev";

import {
  entriesOf,
  mayReach,
  packages,
  specifierOf,
  standingsOf,
} from "./entries.ts";
import type { EntryRule, PackageRules } from "./entries.ts";

type Rule = Parameters<RuleTester["run"]>[1];
type Visitor = ReturnType<NonNullable<Rule["create"]>>;
/** The node a visitor of `K` is given. */
type NodeOf<K extends string> = Parameters<NonNullable<Visitor[K]>>[0];
type ImportSource = NodeOf<"ImportExpression">["source"];
type Callee = NodeOf<"CallExpression">["callee"];

/** The package a file is a source of, and its path in that package. */
const sourceOf = (
  filename: string
): { readonly rules: PackageRules; readonly file: string } | undefined => {
  const match = /(?:^|\/)packages\/([^/]+)\/(src\/.+)$/u.exec(
    filename.replaceAll("\\", "/")
  );
  const rules = packages.find((one) => one.dir === match?.[1]);
  return match === null || rules === undefined
    ? undefined
    : { rules, file: match[2]! };
};

/** Where a relative specifier leads, from a file: "src/Ecs/World.ts" and "../App" give "src/App". */
const resolve = (file: string, specifier: string): string => {
  const parts = file.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "..") {
      parts.pop();
    } else if (part !== ".") {
      parts.push(part);
    }
  }
  return parts.join("/");
};

const entryImports: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A source file imports only what the entry it is behind may import, and a source or an example names a package of the workspace by one of its entries (tooling/lint/entries.ts).",
    },
  },
  create: (context) => {
    const source = sourceOf(context.filename);
    const example = /(?:^|\/)(examples\/.+)$/u.exec(
      context.filename.replaceAll("\\", "/")
    )?.[1];
    const file = source?.file ?? example;
    if (file === undefined) {
      return {};
    }
    const own: EntryRule | undefined = source?.rules.ofFile(source.file);
    const workspaces = workspacesOf(context.cwd);
    const check = (node: ImportSource): void => {
      if (node.type !== "Literal") {
        return;
      }
      const specifier = node.value;
      if (typeof specifier !== "string") {
        return;
      }
      if (specifier.startsWith(".")) {
        if (source === undefined || own === undefined) {
          return;
        }
        const target = resolve(file, specifier);
        if (!mayReach(own, source.rules.ofFile(target))) {
          context.report({
            node,
            message: `${file} must not import ${specifier} (${target}): ${own.says}.`,
          });
        }
        return;
      }
      if (own !== undefined && !own.may(specifier)) {
        context.report({
          node,
          message: `${file} must not import "${specifier}": ${own.says}.`,
        });
        return;
      }
      const named = workspaces.find(
        ({ name }) => specifier === name || specifier.startsWith(`${name}/`)
      );
      if (named !== undefined && !named.specifiers.has(specifier)) {
        context.report({
          node,
          message: `${file} must not import "${specifier}": the exports of ${named.name}'s package.json name no such entry, so no program can import it. Import one of the entries it names.`,
        });
      }
    };
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => {
        if (node.source !== null) {
          check(node.source);
        }
      },
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
    };
  },
};

/** What a page has and Node does not. */
const pageNames = new Set([
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "createImageBitmap",
  "AudioContext",
  "OfflineAudioContext",
  "navigator",
  "document",
  "window",
  "addEventListener",
]);

const noPage: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A source file behind an entry that runs outside a page names nothing only a page has.",
    },
  },
  create: (context) => {
    const source = sourceOf(context.filename);
    if (source === undefined || source.rules.ofFile(source.file).page) {
      return {};
    }
    const { file } = source;
    // Where one was found: `{ navigator }` is a key and a variable at once.
    const found = new Set<number>();
    return {
      // Every name in the file: a variable, a property, a key, a type.
      Identifier: (node) => {
        if (pageNames.has(node.name) && !found.has(node.start)) {
          found.add(node.start);
          context.report({
            node,
            message: `${file} must not name ${node.name}, which only a page has: it is behind an entry that runs in Node too. What only a page can use goes in src/Browser/.`,
          });
        }
      },
    };
  },
};

/**
 * What compiles its argument: called, and constructed. What `each` hands out was once classes
 * made this way: see `makeAccessor`.
 */
const compilesCalled = new Set(["eval", "Function"]);
const compilesConstructed = new Set([
  "Function",
  "AsyncFunction",
  "GeneratorFunction",
  "AsyncGeneratorFunction",
]);

/** The name a callee is called by: `eval` in `eval(text)` and in `globalThis.eval(text)`. */
const nameOf = (callee: Callee): string | undefined => {
  if (callee.type === "Identifier") {
    return callee.name;
  }
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
  ) {
    return callee.property.name;
  }
  return undefined;
};

const noCodeFromText: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "No source makes code from text, which a strict Content Security Policy forbids.",
    },
  },
  create: (context) => {
    const report = (
      node: NodeOf<"CallExpression"> | NodeOf<"NewExpression">,
      name: string
    ): void =>
      context.report({
        node,
        message: `${name} makes code from text, which a strict Content Security Policy forbids, so a game that sets one could not run. Write the code out, or build it from closures.`,
      });
    return {
      CallExpression: (node) => {
        const name = nameOf(node.callee);
        if (name !== undefined && compilesCalled.has(name)) {
          report(node, name);
        }
      },
      NewExpression: (node) => {
        const name = nameOf(node.callee);
        if (name !== undefined && compilesConstructed.has(name)) {
          report(node, `new ${name}`);
        }
      },
    };
  },
};

const noExponent: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "No source raises a number to a power with ** or **=, which each engine may round its own way, as it may Math.pow.",
    },
  },
  create: (context) => {
    const report = (
      node: NodeOf<"BinaryExpression"> | NodeOf<"AssignmentExpression">
    ): void =>
      context.report({
        node,
        message: `ECMAScript lets each engine round ${node.operator} its own way, as it does Math.pow, so peers on different engines that ran it in a tick would come apart. Multiply, which IEEE 754 rounds one way, and write a power of two out as its number, 4_294_967_296, or as 1 << n for an n under 31.`,
      });
    return {
      BinaryExpression: (node) => {
        if (node.operator === "**") {
          report(node);
        }
      },
      AssignmentExpression: (node) => {
        if (node.operator === "**=") {
          report(node);
        }
      },
    };
  },
};

/** What runs an Effect by hand, as `Effect.<name>`. */
const runsByHand = new Set([
  "runSync",
  "runSyncExit",
  "runSyncWith",
  "runSyncExitWith",
  "runPromise",
  "runPromiseExit",
  "runPromiseWith",
  "runPromiseExitWith",
]);

const noRunInTests: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A test of a package is an Effect itself, with it.effect, and runs none by hand, nor does a helper of one.",
    },
  },
  create: (context) => ({
    MemberExpression: (node) => {
      if (
        !node.computed &&
        node.object.type === "Identifier" &&
        node.object.name === "Effect" &&
        node.property.type === "Identifier" &&
        runsByHand.has(node.property.name)
      ) {
        context.report({
          node,
          message: `Effect.${node.property.name} runs an Effect by hand. A test is an Effect itself: write it with it.effect from @effect/vitest, or it.live where it waits in real time, and yield* the effect in it. A helper of a test returns the effect for the test to yield*.`,
        });
      }
    },
  }),
};

/** Whether an expression is `yield* Effect.exit(...)`. */
const yieldsExit = (
  node: NodeOf<"ExpressionStatement">["expression"]
): boolean =>
  node.type === "YieldExpression" &&
  node.delegate &&
  node.argument?.type === "CallExpression" &&
  dottedName(node.argument.callee) === "Effect.exit";

const noDroppedExit: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A test does not drop what yield* Effect.exit(...) gives, alone or under void: it asserts it.",
    },
  },
  create: (context) => ({
    ExpressionStatement: (node) => {
      const { expression } = node;
      if (
        yieldsExit(expression) ||
        (expression.type === "UnaryExpression" &&
          expression.operator === "void" &&
          yieldsExit(expression.argument))
      ) {
        context.report({
          node,
          message:
            "This drops the exit of Effect.exit, so the test passes whether the effect succeeded, failed or died. Assert it, as expect(yield* Effect.exit(app.dispatch(Go))).toEqual(Exit.fail(Refused.make({}))) does, or yield* the effect alone where it must succeed.",
        });
      }
    },
  }),
};

type Expression = NodeOf<"ExpressionStatement">["expression"];

/** Whether an expression is a function that forks: `Effect.runFork`, or what `Effect.runForkWith(context)` makes. */
const forks = (node: Expression): boolean =>
  (node.type === "MemberExpression" && dottedName(node) === "Effect.runFork") ||
  (node.type === "CallExpression" &&
    dottedName(node.callee) === "Effect.runForkWith");

/** Whether a call runs an Effect through `pipe`, with the function last: `effect.pipe(Effect.runFork)`. */
const pipes = (node: NodeOf<"CallExpression">): boolean =>
  (node.callee.type === "Identifier" && node.callee.name === "pipe") ||
  (node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === "pipe");

/**
 * Whether what an expression gives is dropped: it is a statement of its own, under `void` or
 * not, or the body of an arrow function that is a callback, assigned to a property or passed to a
 * call, whose caller drops what it returns, as a page drops what an `onclick` returns.
 */
const dropped = (node: Expression): boolean => {
  const { parent } = node;
  switch (parent.type) {
    case "ExpressionStatement":
      return true;
    case "ChainExpression":
    case "ParenthesizedExpression":
      return dropped(parent);
    case "UnaryExpression":
      return parent.operator === "void" && dropped(parent);
    case "ConditionalExpression":
      return parent.test !== node && dropped(parent);
    case "LogicalExpression":
      return parent.right === node && dropped(parent);
    case "SequenceExpression":
      return parent.expressions.at(-1) !== node || dropped(parent);
    case "ArrowFunctionExpression": {
      const callback = parent.parent;
      return (
        parent.expression &&
        ((callback.type === "AssignmentExpression" &&
          callback.right === parent) ||
          ((callback.type === "CallExpression" ||
            callback.type === "NewExpression") &&
            callback.arguments.includes(parent)))
      );
    }
    default:
      return false;
  }
};

/**
 * A fiber that `Effect.runFork` or `Effect.runForkWith` starts holds what its effect fails with,
 * and no one hears of it unless its exit is read: Effect reports nothing of a fiber no one reads.
 * This refuses the call whose fiber is dropped, by a statement of its own or by a callback, as
 * `button.onclick = () => run(Save.write("slot", save))` drops it. It follows a variable that
 * holds the function that forks, `const run = Effect.runForkWith(context)`, but not a function
 * that returns one, nor one passed as an argument. It takes every call that is given a callback
 * for one that drops what the callback returns, as `addEventListener` does. The packages' own
 * runner reads the fiber of the callback it is given, and the packages drop only the fibers of
 * effects that cannot fail, such as `Effect.logWarning`'s, so oxlint.config.ts turns it on for
 * the examples alone, and website/scripts/check-snippets.mjs for the code of the site's pages.
 */
const noDroppedFiber: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "No statement or callback drops the fiber that Effect.runFork or Effect.runForkWith returns, which holds what the effect fails with.",
    },
  },
  create: (context) => {
    const check = (call: NodeOf<"CallExpression">): void => {
      if (dropped(call)) {
        context.report({
          node: call,
          message:
            "This drops the fiber that Effect.runFork or Effect.runForkWith returns, so what the effect fails with is lost: no one reads the fiber's exit, and Effect reports nothing of it. Where the effect finishes at once, as a page's own store does, run it with Effect.runSyncWith(context), which throws what it fails with to the caller, and a page reports what a callback throws. Where it may wait, run it with Effect.runPromiseWith(context), whose promise rejects with what it fails with, and a page reports a rejection no one handles. Or keep the fiber, and read its exit.",
        });
      }
    };
    return {
      CallExpression: (node) => {
        const last = node.arguments.at(-1);
        if (
          (node.callee.type !== "Super" && forks(node.callee)) ||
          (pipes(node) &&
            last !== undefined &&
            last.type !== "SpreadElement" &&
            forks(last))
        ) {
          check(node);
        }
      },
      VariableDeclarator: (node) => {
        if (node.init === null || !forks(node.init)) {
          return;
        }
        for (const variable of context.sourceCode.getDeclaredVariables(node)) {
          for (const { identifier } of variable.references) {
            const { parent } = identifier;
            if (
              parent.type === "CallExpression" &&
              (parent.callee === identifier ||
                (pipes(parent) && parent.arguments.at(-1) === identifier))
            ) {
              check(parent);
            }
          }
        }
      },
    };
  },
};

/** A node as far as finding what encloses it needs. */
interface Enclosing {
  readonly type: string;
  readonly parent?: Enclosing | null;
}

/** The kinds of node whose body runs each time it is called. */
const functionKinds = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);

const topLevelClasses: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "A class is declared at the top level of its module, not inside a function.",
    },
  },
  create: (context) => {
    const check = (node: NodeOf<"ClassDeclaration">): void => {
      let up: Enclosing | null | undefined = node.parent;
      for (; up !== null && up !== undefined; up = up.parent) {
        if (functionKinds.has(up.type)) {
          context.report({
            node,
            message: `${node.id ? `The class ${node.id.name}` : "This class"} is declared inside a function, which makes a new class each time it runs and hides it from the rest of the module. Declare it at the top level, and pass what it used from the function to its constructor.`,
          });
          return;
        }
      }
    };
    return { ClassDeclaration: check, ClassExpression: check };
  },
};

type Context = Parameters<NonNullable<Rule["create"]>>[0];
type Scope = Context["sourceCode"]["scopeManager"]["scopes"][number];
type Reference = Scope["through"][number];
type Variable = NonNullable<Reference["resolved"]>;
type Definition = Variable["defs"][number];
type TickCode = NodeOf<"CallExpression">["arguments"][number];

/** The calls whose last argument is code of the tick: `System.tick("Move", function* () { ... })`. */
const tickCallees = new Set([
  "System.tick",
  "State.onEnter",
  "State.onExit",
  "Action.handler",
]);

/** The methods that change their object: an array's, a map's, a set's. */
const changesItsObject = new Set([
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "fill",
  "copyWithin",
  "set",
  "add",
  "delete",
  "clear",
]);

/** The functions that change the object they are given first: `Object.assign(state, next)`. */
const changesWhatItIsGiven = new Set([
  "Object.assign",
  "Object.defineProperties",
  "Object.defineProperty",
  "Object.setPrototypeOf",
  "Reflect.defineProperty",
  "Reflect.deleteProperty",
  "Reflect.set",
  "Reflect.setPrototypeOf",
]);

/** What gives an expression a type, and nothing else: `state!`, `state as Kept`. */
type Typed =
  | NodeOf<"TSAsExpression">
  | NodeOf<"TSNonNullExpression">
  | NodeOf<"TSSatisfiesExpression">
  | NodeOf<"TSTypeAssertion">
  | NodeOf<"ParenthesizedExpression">;

const typings = new Set([
  "TSAsExpression",
  "TSNonNullExpression",
  "TSSatisfiesExpression",
  "TSTypeAssertion",
  "ParenthesizedExpression",
]);

const isTyped = (node: { readonly type: string }): node is Typed =>
  typings.has(node.type);

/**
 * The code of the tick a call is given: its last argument, or the `setup` of `Plugin.make`'s
 * options.
 */
const tickCodeOf = (node: NodeOf<"CallExpression">): TickCode | undefined => {
  const { callee } = node;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.object.type !== "Identifier" ||
    callee.property.type !== "Identifier"
  ) {
    return undefined;
  }
  const name = `${callee.object.name}.${callee.property.name}`;
  if (tickCallees.has(name)) {
    return node.arguments.at(-1);
  }
  const options = node.arguments[1];
  if (name !== "Plugin.make" || options?.type !== "ObjectExpression") {
    return undefined;
  }
  for (const property of options.properties) {
    if (
      property.type === "Property" &&
      !property.computed &&
      property.key.type === "Identifier" &&
      property.key.name === "setup"
    ) {
      return property.value;
    }
  }
  return undefined;
};

interface Span {
  readonly start: number;
  readonly end: number;
}

const within = (node: Span, body: Span): boolean =>
  node.start >= body.start && node.end <= body.end;

type Chain = Reference["identifier"] | NodeOf<"MemberExpression"> | Typed;

/** What code changes through a name it did not declare. */
interface Change {
  /** The object it changes: `state` of `state.count += 1`, `state.list` of `state.list.push(1)`. */
  readonly object: Chain | NodeOf<"MemberExpression">["object"];
  /** Whether only a method's name says so, as `push` and `set` do of an array or a map. */
  readonly byName: boolean;
}

/** An expression beneath what only gives it a type: `state` of `state!` and of `state as Kept`. */
const untyped = (node: Change["object"]): Change["object"] =>
  isTyped(node) ? untyped(node.expression) : node;

/**
 * Whether a call changes the object it is given first, as `Object.assign(state, next)` does,
 * where `Object` is the global, which the module doesn't declare.
 */
const changesWhatItGives = (
  reference: Reference,
  call: NodeOf<"CallExpression">,
  given: Chain
): boolean => {
  const { callee } = call;
  if (
    call.arguments[0] !== given ||
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.object.type !== "Identifier" ||
    callee.property.type !== "Identifier" ||
    !changesWhatItIsGiven.has(`${callee.object.name}.${callee.property.name}`)
  ) {
    return false;
  }
  const global = callee.object;
  return reference.from.references.some(
    (one) =>
      one.identifier === global &&
      (one.resolved === null || one.resolved.defs.length === 0)
  );
};

/**
 * What code changes through a name it did not declare, if it changes anything: `state` of
 * `state.count += 1`, `delete state.key`, `[state.a] = list`, `for (state.key of keys)` and
 * `Object.assign(state, next)`, and `state.list` of `state.list.push(1)`. Setting the name
 * itself is a write of its reference.
 */
const changeOf = (reference: Reference): Change | undefined => {
  let top: Chain = reference.identifier;
  for (;;) {
    const parent: Scope["block"] = top.parent;
    if (
      (parent.type === "MemberExpression" && parent.object === top) ||
      (isTyped(parent) && parent.expression === top)
    ) {
      top = parent;
    } else {
      break;
    }
  }
  const { parent } = top;
  if (
    parent.type === "CallExpression" &&
    changesWhatItGives(reference, parent, top)
  ) {
    return { object: top, byName: false };
  }
  if (top.type !== "MemberExpression") {
    return undefined;
  }
  const certain = { object: top.object, byName: false };
  switch (parent.type) {
    case "AssignmentExpression":
    case "AssignmentPattern":
      return parent.left === top ? certain : undefined;
    case "UpdateExpression":
    case "ArrayPattern":
      return certain;
    case "RestElement":
      return parent.argument === top ? certain : undefined;
    case "Property":
      return parent.value === top && parent.parent.type === "ObjectPattern"
        ? certain
        : undefined;
    case "ForInStatement":
    case "ForOfStatement":
      return parent.left === top ? certain : undefined;
    case "UnaryExpression":
      return parent.operator === "delete" ? certain : undefined;
    case "CallExpression":
      return parent.callee === top &&
        !top.computed &&
        top.property.type === "Identifier" &&
        changesItsObject.has(top.property.name)
        ? { object: top.object, byName: true }
        : undefined;
    default:
      return undefined;
  }
};

/**
 * Whether the code of the tick changes what a name it did not declare names: `n++`,
 * `list.push(x)`, `delete cache.key`, `Object.assign(state, next)`.
 */
const changes = (reference: Reference): boolean => {
  if (reference.resolved?.defs.some((def) => def.type === "ImportBinding")) {
    return false;
  }
  if (reference.isWrite()) {
    return !reference.init;
  }
  return changeOf(reference) !== undefined;
};

/** The calls whose last argument is the code of a system between ticks: `System.frame("Draw", function* () { ... })`. */
const betweenCallees = new Set(["System.frame", "System.input"]);

/** The code of a frame or an input system a call is given: its last argument. */
const betweenCodeOf = (
  node: NodeOf<"CallExpression">
): TickCode | undefined => {
  const { callee } = node;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.object.type !== "Identifier" ||
    callee.property.type !== "Identifier" ||
    !betweenCallees.has(`${callee.object.name}.${callee.property.name}`)
  ) {
    return undefined;
  }
  return node.arguments.at(-1);
};

/** The references of code to names it did not declare. */
const throughOf = (context: Context, body: Span): Reference[] =>
  context.sourceCode.scopeManager.scopes.flatMap((scope) =>
    scope.upper === null ||
    !within(scope.block, body) ||
    within(scope.upper.block, body)
      ? []
      : scope.through
  );

/** A function, as code given by name or called by name is declared: one type for a declaration and an expression. */
type Code = NodeOf<"FunctionDeclaration"> | NodeOf<"ArrowFunctionExpression">;

/** The function a variable names, if it is declared as one: `function* draw() {}`, `const draw = () => {}`. */
const functionOf = (variable: Reference["resolved"]): Code | undefined => {
  for (const { name, node, parent } of variable?.defs ?? []) {
    if (node.type === "FunctionDeclaration" && node.body !== null) {
      return node;
    }
    if (
      node.type === "VariableDeclarator" &&
      node.id === name &&
      parent?.type === "VariableDeclaration" &&
      parent.kind === "const"
    ) {
      let made = node.init;
      while (made !== null && isTyped(made)) {
        made = made.expression;
      }
      if (
        made?.type === "FunctionExpression" ||
        made?.type === "ArrowFunctionExpression"
      ) {
        return made;
      }
    }
  }
  return undefined;
};

/** The function of its module that code calls by a name it did not declare: `bump` of `bump()`. */
const calledBy = (reference: Reference): Code | undefined => {
  const { identifier } = reference;
  return identifier.parent.type === "CallExpression" &&
    identifier.parent.callee === identifier
    ? functionOf(reference.resolved)
    : undefined;
};

/** What a module makes its own collections with, called with `new`. */
const collections = new Set(["Array", "Map", "Set"]);

/**
 * How a module made what it keeps at its top: `"collection"`, an array, a `Map` or a `Set`,
 * `let seen = new Set<number>()`, whose methods say by their names that they change it;
 * `"object"`, `const state = { count: 0 }`, which has no method of those names, so that a name
 * says so of a member alone, as of `state.list` in `state.list.push(1)`; or `"made"`, anything
 * else, `const tracker = new Tracker()`, a function's result, a function or a class, whose
 * methods' names say nothing.
 */
type Made = "collection" | "object" | "made";

/** How a module made what it keeps at its top with a value: a declaration's initializer. */
const madeAs = (value: unknown): Made => {
  let made = value;
  while (isNode(made) && typings.has(made.type)) {
    made = field(made, "expression");
  }
  if (!isNode(made)) {
    return "made";
  }
  if (made.type === "ObjectExpression") {
    return "object";
  }
  if (made.type === "ArrayExpression") {
    return "collection";
  }
  if (made.type !== "NewExpression" || made.callee.type !== "Identifier") {
    return "made";
  }
  const { name } = made.callee;
  return name === "Object"
    ? "object"
    : collections.has(name)
      ? "collection"
      : "made";
};

/**
 * Whether a change changes what a module made at its top, `kept`: any that syntax is sure of,
 * and one that a method's name says of a collection, or of a member of an object.
 */
const changesWhatIsMade = (
  made: Made,
  change: Change,
  kept: Change["object"]
): boolean =>
  !change.byName ||
  made === "collection" ||
  (made === "object" && untyped(change.object) !== kept);

/** How its module made what a variable declared at its top names; nothing, for one declared with `declare`. */
const madeAtTop = (variable: Variable): Made | undefined => {
  if (variable.scope.type !== "module") {
    return undefined;
  }
  for (const { name, node, parent } of variable.defs) {
    if (node.type === "VariableDeclarator") {
      if (parent?.type === "VariableDeclaration" && parent.declare) {
        return undefined;
      }
      return node.id === name ? madeAs(node.init) : "made";
    }
    if (
      (node.type === "FunctionDeclaration" ||
        node.type === "ClassDeclaration") &&
      !node.declare
    ) {
      return "made";
    }
  }
  return undefined;
};

/** The programs of the modules of a game that its code imports, as each was last read. */
const programs = new Map<
  string,
  { readonly stamp: number; readonly program: Program }
>();

const programOf = (file: string): Program => {
  const stamp = statSync(file).mtimeMs;
  const known = programs.get(file);
  if (known?.stamp === stamp) {
    return known.program;
  }
  const { program } = parseSync(file, readFileSync(file, "utf8"));
  programs.set(file, { stamp, program });
  return program;
};

/** How the module a relative specifier leads to from a file made what it exports under a name. */
const madeBy = (
  from: string,
  specifier: string,
  name: string,
  seen: Set<string>
): Made | undefined => {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    return undefined;
  }
  const file = resolveFile(join(dirname(from), specifier));
  return file === undefined ? undefined : exportedBy(file, name, seen);
};

/** How a module made what it declares at its top under a name, or what it imports under it. */
const declaredIn = (
  file: string,
  program: Program,
  name: string,
  seen: Set<string>
): Made | undefined => {
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration"
        ? statement.declaration
        : statement;
    if (declaration?.type === "VariableDeclaration") {
      const declarator = declaration.declarations.find(
        ({ id }) => id.type === "Identifier" && id.name === name
      );
      if (declarator !== undefined) {
        return declaration.declare ? undefined : madeAs(declarator.init);
      }
    } else if (
      declaration?.type === "FunctionDeclaration" ||
      declaration?.type === "ClassDeclaration"
    ) {
      if (declaration.id?.name === name) {
        return declaration.declare ? undefined : "made";
      }
    } else if (
      declaration?.type === "ImportDeclaration" &&
      declaration.importKind !== "type"
    ) {
      const specifier = declaration.specifiers.find(
        ({ local }) => local.name === name
      );
      if (specifier !== undefined) {
        return specifier.type === "ImportNamespaceSpecifier" ||
          (specifier.type === "ImportSpecifier" &&
            specifier.importKind === "type")
          ? undefined
          : madeBy(
              file,
              declaration.source.value,
              specifier.type === "ImportDefaultSpecifier"
                ? "default"
                : nameOfSpecifier(specifier.imported),
              seen
            );
      }
    }
  }
  return undefined;
};

/** How a module made what it exports under a name, following what it exports from another. */
const exportedBy = (
  file: string,
  name: string,
  seen: Set<string>
): Made | undefined => {
  const key = `${name} of ${file}`;
  if (seen.has(key)) {
    return undefined;
  }
  seen.add(key);
  const program = programOf(file);
  for (const statement of program.body) {
    if (
      statement.type === "ExportNamedDeclaration" &&
      statement.exportKind !== "type"
    ) {
      if (declaredBy(statement).some((id) => id.name === name)) {
        return declaredIn(file, program, name, seen);
      }
      const specifier = statement.specifiers.find(
        (one) =>
          one.exportKind !== "type" && nameOfSpecifier(one.exported) === name
      );
      if (specifier !== undefined) {
        const local = nameOfSpecifier(specifier.local);
        return statement.source === null
          ? declaredIn(file, program, local, seen)
          : madeBy(file, statement.source.value, local, seen);
      }
    } else if (
      statement.type === "ExportDefaultDeclaration" &&
      name === "default"
    ) {
      const { declaration } = statement;
      return declaration.type === "Identifier"
        ? declaredIn(file, program, declaration.name, seen)
        : declaration.type === "TSInterfaceDeclaration"
          ? undefined
          : madeAs(declaration);
    }
  }
  // `export * from` gives every name of the other module but its default.
  for (const statement of program.body) {
    if (
      name !== "default" &&
      statement.type === "ExportAllDeclaration" &&
      statement.exported === null &&
      statement.exportKind !== "type"
    ) {
      const made = madeBy(file, statement.source.value, name, seen);
      if (made !== undefined) {
        return made;
      }
    }
  }
  return undefined;
};

/** The member of a namespace imported whole that code changes: `Hud.hud` of `Hud.hud.shown += 1`, none of `Hud.set(1)`. */
const memberOf = (
  reference: Reference,
  change: Change
):
  | { readonly node: NodeOf<"MemberExpression">; readonly name: string }
  | undefined => {
  const { identifier } = reference;
  const { parent } = identifier;
  return parent.type === "MemberExpression" &&
    parent.object === identifier &&
    !parent.computed &&
    parent.property.type === "Identifier" &&
    untyped(change.object) !== identifier
    ? { node: parent, name: parent.property.name }
    : undefined;
};

/**
 * How a module of the game made what an import names: what the module a relative import leads
 * to exports under the name imported, or, for a namespace imported whole, under the member
 * changed. A package's are left alone, since `HashMap.set(map, key, value)` changes nothing.
 */
const madeByImport = (
  filename: string,
  { node, parent }: Definition,
  member: string | undefined
): Made | undefined => {
  if (parent?.type !== "ImportDeclaration" || parent.importKind === "type") {
    return undefined;
  }
  const name =
    node.type === "ImportSpecifier"
      ? node.importKind === "type"
        ? undefined
        : node.imported.type === "Identifier"
          ? node.imported.name
          : node.imported.value
      : node.type === "ImportDefaultSpecifier"
        ? "default"
        : member;
  return name === undefined
    ? undefined
    : madeBy(filename, parent.source.value, name, new Set());
};

/**
 * Code of the tick keeps what it changes in the world, and a frame or an input system keeps
 * what it sets between frames in a `System.local`. A change is an assignment, an update or a
 * `delete` of a member, a member that a destructuring or a `for` loop assigns, the object that
 * `Object.assign` and its like are given first, and a call of a method named as those of an
 * array, a map or a set that change it are. Of the code of the tick, it reads what is written
 * in the call, and leaves imports alone, since `HashMap.set(map, key, value)` changes nothing.
 *
 * A frame system draws by changing objects outside it, a canvas or a camera that it gets from a
 * service, so of its code two changes are refused: setting a variable declared outside it, and
 * changing an object made once at the top of a module of the game, its own or one it imports
 * by a relative path, followed through the modules that export the object again. A method's
 * name says that it changes an array, a `Map` or a `Set`, or a member of an object, but not
 * what a function or a class makes: a vector's `set` changes it, and a persistent list's
 * `push` makes another, so of that only a change syntax is sure of is refused. It reads code
 * given by name as it reads code written in the call, and the functions of its module that the
 * code calls by name, and those they call. Syntax can't tell whether a function that makes a
 * system runs once for the game or once for each app, so an object handed to such a function,
 * or made in it, is let through, as is a function of another module that the code calls. The
 * repository's tests record what systems did in arrays outside them, so oxlint.config.ts
 * leaves test/ out.
 */
const noOutsideState: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "The code of the tick (a system of the tick, a state's hook, an action's handler, a plugin's setup) changes nothing declared outside it, and a frame or an input system, or a function of its module it calls, sets no variable declared outside it and changes no object made at the top of its module or of a module of the game it imports.",
    },
  },
  create: (context) => {
    /** What is refused, once however many systems reach it. */
    const refused = new Set<Reference["identifier"]>();
    /** Refuses what the code of a frame or an input system, or a function it calls, `via`, sets or changes. */
    const check = (
      code: Span,
      via: string | undefined,
      seen: Set<Span>
    ): void => {
      for (const reference of throughOf(context, code)) {
        const called = calledBy(reference);
        if (called !== undefined && !seen.has(called)) {
          seen.add(called);
          check(called, reference.identifier.name, seen);
        }
        const { identifier } = reference;
        const imported = reference.resolved?.defs.find(
          (def) => def.type === "ImportBinding"
        );
        if (reference.isWrite()) {
          if (
            !reference.init &&
            imported === undefined &&
            !refused.has(identifier)
          ) {
            refused.add(identifier);
            context.report({
              node: identifier,
              message: `This sets ${identifier.name}, a variable declared outside ${via === undefined ? "the frame or input system it is in" : `${via}, which a frame or an input system calls`}: every app of the game shares it, and closing an app doesn't let go of it. Keep what a frame or an input system keeps from one frame to the next in a System.local, of which each app has its own: const Kept = System.local(() => ({ ${identifier.name}: ... })), then (yield* System.Kept(Kept)).${identifier.name} in the system.`,
            });
          }
          continue;
        }
        const change = changeOf(reference);
        if (change === undefined || refused.has(identifier)) {
          continue;
        }
        const member =
          imported?.node.type === "ImportNamespaceSpecifier"
            ? memberOf(reference, change)
            : undefined;
        const made =
          imported !== undefined
            ? madeByImport(context.filename, imported, member?.name)
            : reference.resolved === null
              ? undefined
              : madeAtTop(reference.resolved);
        if (
          made === undefined ||
          !changesWhatIsMade(made, change, member?.node ?? identifier)
        ) {
          continue;
        }
        const name = member?.name ?? identifier.name;
        const shown =
          member === undefined ? name : `${identifier.name}.${member.name}`;
        refused.add(identifier);
        context.report({
          node: identifier,
          message: `This changes ${shown}, an object its module makes once, from ${via === undefined ? "a frame or an input system" : `${via}, which a frame or an input system calls`}: every app of the game shares it, and closing an app doesn't let go of it. Make it in a System.local, of which each app has its own: const Kept = System.local(() => ...), the dots being what makes ${shown} now, then const ${name} = yield* System.Kept(Kept) in the system. What code outside the app reads, such as what it draws on, is given to the app as a service instead.`,
        });
      }
    };
    return {
      CallExpression: (node) => {
        const tick = tickCodeOf(node);
        if (tick !== undefined) {
          for (const reference of throughOf(context, tick)) {
            if (changes(reference)) {
              context.report({
                node: reference.identifier,
                message: `This changes ${reference.identifier.name}, which is declared outside the code of the tick it is in: a refused action doesn't undo it, and a save, a rewind or a replay doesn't hold it. Keep the state in the world, as a component or a singleton, or, for a cache rebuilt from the world, in a Field.transient field of a singleton.`,
              });
            }
          }
          return;
        }
        const between = betweenCodeOf(node);
        const code =
          between?.type === "Identifier"
            ? functionOf(
                context.sourceCode
                  .getScope(between)
                  .references.find((one) => one.identifier === between)
                  ?.resolved ?? null
              )
            : between;
        if (code !== undefined) {
          check(code, undefined, new Set([code]));
        }
      },
    };
  },
};

const noMemberOnlyForAType: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A type carries a parameter that no member holds under a key its module declares and doesn't export, not under an optional member named with an underscore.",
    },
  },
  create: (context) => ({
    TSPropertySignature: (node) => {
      if (
        node.optional &&
        !node.computed &&
        node.key.type === "Identifier" &&
        node.key.name.startsWith("_")
      ) {
        context.report({
          node: node.key,
          message: `${node.key.name} holds no value and only carries a type, and an editor offers it to a game and the reference page shows it. Key it by a symbol the module declares and doesn't export, declare const Types: unique symbol, as Plugin.Plugin keeps its types under [Types].`,
        });
      }
    },
  }),
};

/** The types of an id: what only src/Ecs/component.ts converts a number to, or an id from. */
const idTypes = new Set(["Entity", "Spawned", "EntityColumn"]);

/** Whether a type names an id's type anywhere in it: `Entity`, `Entity.Ref`, `Entity[]`, `Codec<Entity, number>`. */
const namesAnId = (node: unknown): boolean => {
  if (typeof node !== "object" || node === null) {
    return false;
  }
  const { type } = node as { readonly type?: unknown };
  if (type === "TSTypeReference") {
    let name = (node as NodeOf<"TSTypeReference">).typeName;
    while (name.type === "TSQualifiedName") {
      name = name.left;
    }
    if (name.type === "Identifier" && idTypes.has(name.name)) {
      return true;
    }
  }
  return Object.entries(node).some(
    ([key, child]) =>
      key !== "parent" &&
      (Array.isArray(child) ? child.some(namesAnId) : namesAnId(child))
  );
};

const idCasts: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Only src/Ecs/component.ts asserts that a value is an id, where an id and its number are converted.",
    },
  },
  create: (context) => {
    const check = (
      node: NodeOf<"TSAsExpression"> | NodeOf<"TSTypeAssertion">
    ): void => {
      if (namesAnId(node.typeAnnotation)) {
        context.report({
          node,
          message:
            "This asserts that a value is an entity's id, which the compiler then takes on trust: a number that is no id, or an id cut to 32 bits, would pass. A game keeps an id in a Field.entity or a relation, turns a stored one back with world.live, and reads its parts with entityIndex and entityGeneration. The storage core converts with idOf and entityOf from src/Ecs/component.ts, the one place that may. A value whose type is taken from what it starts as is given its type instead: View.define<readonly Entity[]>(name, []).",
        });
      }
    };
    return { TSAsExpression: check, TSTypeAssertion: check };
  },
};

/** An export whose doc comment says `@internal`, and whether a source of the packages uses it. */
interface Internal {
  readonly file: string;
  readonly name: string;
  readonly start: number;
  readonly end: number;
  /** The statement that exports it, inside which it does not use itself. */
  readonly statement: Node;
  used: boolean;
}

/** A source file of a package, as no-unused-internal reads it. */
interface Source {
  readonly file: string;
  /** Its path in its package, such as "src/Action.ts". */
  readonly path: string;
  readonly program: Program;
  /** What a name imported by name stands for: the file it is from, and its name there. */
  readonly imports: Map<
    string,
    { readonly file: string; readonly name: string }
  >;
  /** The file a namespace imported whole is. */
  readonly namespaces: Map<string, string>;
  readonly internals: Map<string, Internal[]>;
  /** The files it re-exports names from, with `export { … } from` or `export type { … } from`. */
  readonly reexports: string[];
  /** Its exports that are not @internal: what a game sees, if the file is public. */
  readonly publics: (
    | ExportNamedDeclaration
    | ExportAllDeclaration
    | ExportDefaultDeclaration
  )[];
  /** Whether the doc comment of a statement or a member says `@internal`. */
  readonly isInternalDoc: (node: Node) => boolean;
}

interface Problem {
  readonly start: number;
  readonly end: number;
  readonly message: string;
}

/**
 * A package under packages/: its name, its folder, the source file of each of its entries, and
 * the specifier a program imports each one by.
 */
interface Workspace {
  readonly name: string;
  readonly dir: string;
  readonly entries: ReadonlySet<string>;
  readonly specifiers: ReadonlySet<string>;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  "type" in value &&
  typeof value.type === "string";

/** Visits a node and every node under it, with the node it is under and the key it is at. */
const walk = (
  node: Node,
  visit: (node: Node, parent: Node | undefined, key: string) => void,
  parent?: Node,
  key = ""
): void => {
  visit(node, parent, key);
  for (const childKey of visitorKeys[node.type] ?? []) {
    const value: unknown = Reflect.get(node, childKey);
    for (const child of Array.isArray(value) ? value : [value]) {
      if (isNode(child)) {
        walk(child, visit, node, childKey);
      }
    }
  }
};

/** Where an identifier names what is declared or exported, rather than refers to something. */
const namings = new Set([
  "ImportSpecifier.imported",
  "ImportSpecifier.local",
  "ImportDefaultSpecifier.local",
  "ImportNamespaceSpecifier.local",
  "ExportSpecifier.local",
  "ExportSpecifier.exported",
  "VariableDeclarator.id",
  "FunctionDeclaration.id",
  "FunctionExpression.id",
  "TSDeclareFunction.id",
  "ClassDeclaration.id",
  "ClassExpression.id",
  "TSInterfaceDeclaration.id",
  "TSTypeAliasDeclaration.id",
  "TSEnumDeclaration.id",
  "TSEnumMember.id",
  "TSModuleDeclaration.id",
  "TSTypeParameter.name",
  "FunctionDeclaration.params",
  "FunctionExpression.params",
  "ArrowFunctionExpression.params",
  "TSDeclareFunction.params",
  "TSEmptyBodyFunctionExpression.params",
  "TSMethodSignature.params",
  "TSCallSignatureDeclaration.params",
  "TSConstructSignatureDeclaration.params",
  "TSFunctionType.params",
  "TSConstructorType.params",
  "TSIndexSignature.parameters",
  "TSParameterProperty.parameter",
  "TSQualifiedName.right",
]);

/** Where an identifier is a key, unless it is computed. */
const keys = new Set([
  "MemberExpression.property",
  "Property.key",
  "PropertyDefinition.key",
  "AccessorProperty.key",
  "MethodDefinition.key",
  "TSPropertySignature.key",
  "TSMethodSignature.key",
]);

const refers = (parent: Node | undefined, key: string): boolean => {
  if (parent === undefined) {
    return true;
  }
  const at = `${parent.type}.${key}`;
  return (
    !namings.has(at) &&
    (!keys.has(at) || ("computed" in parent && parent.computed))
  );
};

const resolveFile = (base: string): string | undefined =>
  [base, `${base}.ts`, join(base, "index.ts")].find(
    (candidate) =>
      candidate.endsWith(".ts") &&
      !candidate.endsWith(".d.ts") &&
      existsSync(candidate)
  );

/** The source file a specifier leads to: relative to a file, or a subpath of a package. */
const resolveModule = (
  specifier: string,
  from: string,
  workspaces: readonly Workspace[]
): string | undefined => {
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    return resolveFile(join(dirname(from), specifier));
  }
  const owner = workspaces.find(
    ({ name }) => specifier === name || specifier.startsWith(`${name}/`)
  );
  return (
    owner &&
    resolveFile(
      join(owner.dir, "src", specifier.slice(owner.name.length + 1) || "index")
    )
  );
};

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null
    ? Reflect.get(value, key)
    : undefined;

/** A package, by the name its package.json gives it, and its entries by their `source` condition. */
const workspaceOf = (dir: string): Workspace | undefined => {
  const manifest = join(dir, "package.json");
  if (!existsSync(manifest)) {
    return undefined;
  }
  const json: unknown = JSON.parse(readFileSync(manifest, "utf8"));
  const name = field(json, "name");
  if (typeof name !== "string") {
    return undefined;
  }
  const entries = entriesOf(json);
  return {
    name,
    dir,
    entries: new Set(entries.map(({ file }) => join(dir, file))),
    specifiers: new Set(
      entries.map(({ subpath }) => specifierOf(name, subpath))
    ),
  };
};

/** The packages under packages/ of a workspace. */
const workspacesOf = (cwd: string): readonly Workspace[] => {
  const root = join(cwd, "packages");
  return (existsSync(root) ? readdirSync(root) : []).flatMap(
    (folder) => workspaceOf(join(root, folder)) ?? []
  );
};

const sourceFiles = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".ts") && !file.endsWith(".d.ts"))
        .map((file) => join(dir, file))
    : [];

const nameOfSpecifier = (node: ExportSpecifier["local"]): string =>
  node.type === "Identifier" ? node.name : node.value;

/** The names a statement exports, by the identifiers that declare them. */
const declaredBy = (statement: ExportNamedDeclaration): BindingIdentifier[] => {
  const { declaration } = statement;
  if (declaration === null) {
    return [];
  }
  if (declaration.type === "VariableDeclaration") {
    return declaration.declarations.flatMap((one) =>
      one.id.type === "Identifier" ? [one.id] : []
    );
  }
  return declaration.id?.type === "Identifier" ? [declaration.id] : [];
};

const readSource = (
  file: string,
  workspace: Workspace,
  workspaces: readonly Workspace[]
): Source => {
  const text = readFileSync(file, "utf8");
  const { program, comments } = parseSync(file, text);
  const isInternalDoc = (node: Node): boolean => {
    const doc = comments.findLast((comment) => comment.end <= node.start);
    return (
      doc?.type === "Block" &&
      doc.value.startsWith("*") &&
      /@internal\b/u.test(doc.value) &&
      text.slice(doc.end, node.start).trim() === ""
    );
  };
  const source: Source = {
    file,
    path: relative(workspace.dir, file),
    program,
    imports: new Map(),
    namespaces: new Map(),
    internals: new Map(),
    reexports: [],
    publics: [],
    isInternalDoc,
  };
  for (const statement of program.body) {
    if (statement.type === "ImportDeclaration") {
      const from = resolveModule(statement.source.value, file, workspaces);
      for (const specifier of statement.specifiers) {
        if (from === undefined) {
          break;
        }
        if (specifier.type === "ImportNamespaceSpecifier") {
          source.namespaces.set(specifier.local.name, from);
        } else {
          source.imports.set(specifier.local.name, {
            file: from,
            name:
              specifier.type === "ImportDefaultSpecifier"
                ? "default"
                : nameOfSpecifier(specifier.imported),
          });
        }
      }
    } else if (
      statement.type === "ExportAllDeclaration" ||
      statement.type === "ExportDefaultDeclaration"
    ) {
      source.publics.push(statement);
    } else if (statement.type === "ExportNamedDeclaration") {
      const from =
        statement.source === null
          ? undefined
          : resolveModule(statement.source.value, file, workspaces);
      if (from !== undefined) {
        source.reexports.push(from);
      }
      if (!isInternalDoc(statement)) {
        source.publics.push(statement);
        continue;
      }
      for (const name of declaredBy(statement)) {
        const all = source.internals.get(name.name) ?? [];
        all.push({
          file,
          name: name.name,
          start: name.start,
          end: name.end,
          statement,
          used: false,
        });
        source.internals.set(name.name, all);
      }
    }
  }
  return source;
};

/** The @internal exports of that name in a file. */
const internalsOf = (
  sources: ReadonlyMap<string, Source>,
  file: string | undefined,
  name: string
): readonly Internal[] =>
  (file === undefined ? undefined : sources.get(file)?.internals.get(name)) ??
  [];

/** The @internal exports an identifier of a file refers to: its own, or one it imported. */
const referredBy = (
  sources: ReadonlyMap<string, Source>,
  source: Source,
  name: string
): readonly Internal[] => {
  const imported = source.imports.get(name);
  return [
    ...(source.internals.get(name) ?? []),
    ...internalsOf(sources, imported?.file, imported?.name ?? ""),
  ];
};

/** The @internal exports a node refers to, with the identifier that names each. */
const referencesIn = (
  sources: ReadonlyMap<string, Source>,
  source: Source,
  node: Node,
  found: (internals: readonly Internal[], name: Node) => void
): void =>
  walk(node, (current, parent, key) => {
    if (
      current.type === "MemberExpression" &&
      !current.computed &&
      current.object.type === "Identifier" &&
      current.property.type === "Identifier"
    ) {
      found(
        internalsOf(
          sources,
          source.namespaces.get(current.object.name),
          current.property.name
        ),
        current.property
      );
    } else if (
      current.type === "TSQualifiedName" &&
      current.left.type === "Identifier"
    ) {
      found(
        internalsOf(
          sources,
          source.namespaces.get(current.left.name),
          current.right.name
        ),
        current.right
      );
    } else if (current.type === "Identifier" && refers(parent, key)) {
      found(referredBy(sources, source, current.name), current);
    }
  });

const typeOfParam = (param: ParamPattern): Node | null | undefined => {
  if (param.type === "TSParameterProperty") {
    return param.parameter.typeAnnotation;
  }
  return param.type === "AssignmentPattern"
    ? param.left.typeAnnotation
    : param.typeAnnotation;
};

/** The types a function shows: its type parameters, its parameters' types, what it returns. */
const signatureOf = (fn: Function | ArrowFunctionExpression): Node[] =>
  [fn.typeParameters, ...fn.params.map(typeOfParam), fn.returnType].filter(
    (node) => node !== null && node !== undefined
  );

/** The types a class member shows, unless it is @internal, private or protected. */
const memberSignature = (source: Source, member: ClassElement): Node[] => {
  if (
    source.isInternalDoc(member) ||
    ("accessibility" in member &&
      (member.accessibility === "private" ||
        member.accessibility === "protected"))
  ) {
    return [];
  }
  switch (member.type) {
    case "MethodDefinition":
    case "TSAbstractMethodDefinition":
      return signatureOf(member.value);
    case "PropertyDefinition":
    case "AccessorProperty":
    case "TSAbstractPropertyDefinition":
    case "TSAbstractAccessorProperty":
      return member.typeAnnotation ? [member.typeAnnotation] : [];
    case "TSIndexSignature":
      return [member];
    case "StaticBlock":
      return [];
    default: {
      const unhandled: never = member;
      return unhandled;
    }
  }
};

/** The members a public declaration shows, with the name of each. */
const membersOf = (
  statement: ExportNamedDeclaration
): readonly { readonly node: Node; readonly name: string }[] => {
  const { declaration } = statement;
  const members: readonly Node[] =
    declaration?.type === "TSInterfaceDeclaration" ||
    declaration?.type === "ClassDeclaration"
      ? declaration.body.body
      : declaration?.type === "TSTypeAliasDeclaration" &&
          declaration.typeAnnotation.type === "TSTypeLiteral"
        ? declaration.typeAnnotation.members
        : [];
  return members.flatMap((node) => {
    const key = field(node, "key");
    const name =
      field(key, "type") === "Identifier"
        ? field(key, "name")
        : field(key, "value");
    return typeof name === "string" ? [{ node, name }] : [];
  });
};

/**
 * Whether a member is keyed by a symbol its file declares and doesn't export, as
 * `readonly [Types]?: ...` is under `declare const Types: unique symbol`: no game can name the
 * key, so none reaches the member, and an editor doesn't offer it.
 */
const keyedByOwnSymbol = (program: Program, member: Node): boolean => {
  const key = field(member, "key");
  if (
    field(member, "computed") !== true ||
    field(key, "type") !== "Identifier"
  ) {
    return false;
  }
  const name = field(key, "name");
  return (
    program.body.some(
      (statement) =>
        statement.type === "VariableDeclaration" &&
        statement.declarations.some(
          (one) => one.id.type === "Identifier" && one.id.name === name
        )
    ) &&
    !program.body.some(
      (statement) =>
        statement.type === "ExportNamedDeclaration" &&
        statement.specifiers.some(
          (specifier) => nameOfSpecifier(specifier.local) === name
        )
    )
  );
};

/** The types an export shows a game, in its signature. */
const publicTypes = (
  source: Source,
  statement: ExportNamedDeclaration
): Node[] => {
  const { declaration } = statement;
  switch (declaration?.type) {
    case "FunctionDeclaration":
    case "TSDeclareFunction":
      return signatureOf(declaration);
    case "VariableDeclaration":
      return declaration.declarations.flatMap((one) => [
        ...(one.id.typeAnnotation ? [one.id.typeAnnotation] : []),
        ...(one.init?.type === "ArrowFunctionExpression" ||
        one.init?.type === "FunctionExpression"
          ? signatureOf(one.init)
          : []),
      ]);
    case "TSTypeAliasDeclaration":
      return [declaration];
    case "TSInterfaceDeclaration":
      return [
        ...(declaration.typeParameters ? [declaration.typeParameters] : []),
        ...declaration.extends,
        ...declaration.body.body.filter(
          (member) => !source.isInternalDoc(member)
        ),
      ];
    case "ClassDeclaration":
      return [
        declaration.typeParameters,
        declaration.superClass,
        declaration.superTypeArguments,
        ...(declaration.implements ?? []),
        ...declaration.body.body.flatMap((member) =>
          memberSignature(source, member)
        ),
      ].filter((node) => node !== null && node !== undefined);
    default:
      return [];
  }
};

/**
 * The problems of each file of the packages under `cwd`, with the sources and their times of
 * change they were found in: found again once a source changes, as in an editor.
 */
const analyses = new Map<
  string,
  {
    readonly stamp: string;
    readonly problems: ReadonlyMap<string, readonly Problem[]>;
  }
>();

const analyze = (cwd: string): ReadonlyMap<string, readonly Problem[]> => {
  const workspaces = workspacesOf(cwd);
  const files = workspaces.flatMap((workspace) =>
    sourceFiles(join(workspace.dir, "src")).map((file) => ({
      file,
      workspace,
    }))
  );
  const stamp = [
    ...files.map(({ file }) => `${file}@${statSync(file).mtimeMs}`),
    ...workspaces.flatMap((workspace) => [...workspace.entries]),
  ].join("\n");
  const known = analyses.get(cwd);
  if (known?.stamp === stamp) {
    return known.problems;
  }
  const sources = new Map<string, Source>();
  for (const { file, workspace } of files) {
    sources.set(file, readSource(file, workspace, workspaces));
  }
  // A second pass, since a file is public by the public files that re-export from it.
  const standing = standingsOf(
    workspaces.flatMap((workspace) => [...workspace.entries]),
    (file) => sources.get(file)?.reexports ?? []
  );
  const reexported = (
    source: Source,
    statement: ExportNamedDeclaration,
    specifier: ExportSpecifier
  ): readonly Internal[] => {
    const name = nameOfSpecifier(specifier.local);
    return statement.source === null
      ? referredBy(sources, source, name)
      : internalsOf(
          sources,
          resolveModule(statement.source.value, source.file, workspaces),
          name
        );
  };

  /** The source an `export *` or a dynamic import leads to. */
  const sourceAt = (source: Source, specifier: string): Source | undefined => {
    const file = resolveModule(specifier, source.file, workspaces);
    return file === undefined ? undefined : sources.get(file);
  };

  for (const source of sources.values()) {
    const use = (internals: readonly Internal[], name: Node): void => {
      for (const internal of internals) {
        if (
          internal.file !== source.file ||
          name.start < internal.statement.start ||
          name.end > internal.statement.end
        ) {
          internal.used = true;
        }
      }
    };
    walk(source.program, (node) => {
      if (node.type === "ExportNamedDeclaration") {
        for (const specifier of node.specifiers) {
          use(reexported(source, node, specifier), specifier);
        }
      } else if (
        (node.type === "ImportExpression" ||
          node.type === "ExportAllDeclaration") &&
        node.source.type === "Literal" &&
        typeof node.source.value === "string"
      ) {
        for (const internals of sourceAt(
          source,
          node.source.value
        )?.internals.values() ?? []) {
          use(internals, node);
        }
      }
    });
    referencesIn(sources, source, source.program, use);
  }

  const problems = new Map<string, Problem[]>();
  const report = (file: string, problem: Problem): void => {
    problems.set(file, [...(problems.get(file) ?? []), problem]);
  };
  for (const source of sources.values()) {
    const publics = standing(source.file) === "plumbing" ? [] : source.publics;
    if (standing(source.file) === "entry") {
      for (const statement of publics) {
        if (statement.type !== "ExportNamedDeclaration") {
          continue;
        }
        for (const { node, name } of membersOf(statement)) {
          if (
            source.isInternalDoc(node) &&
            !(
              "accessibility" in node &&
              (node.accessibility === "private" ||
                node.accessibility === "protected")
            ) &&
            !keyedByOwnSymbol(source.program, node)
          ) {
            report(source.file, {
              start: node.start,
              end: node.end,
              message: `${name} is @internal, but it is a member of a public export of the entry ${source.path}, so a game that holds one can call it. Keep it off the public type, in a WeakMap of the module or on an object of a file that no entry is and none re-exports from, or make it public and say what it does.`,
            });
          }
        }
      }
    }
    const reexporting = (internal: Internal, name: Node): void =>
      report(source.file, {
        start: name.start,
        end: name.end,
        message: `${internal.name} is @internal, so a public module must not export it: a game could import it. Import it where it is used, or make it public and give it a doc comment.`,
      });
    for (const statement of publics) {
      if (statement.type === "ExportAllDeclaration") {
        const all = sourceAt(source, statement.source.value);
        // A public module's @internal exports go where it goes, as in Effect's barrels:
        // `export * as Schema from "./Schema"`. Only a file of plumbing is refused.
        if (
          all !== undefined &&
          all.internals.size > 0 &&
          standing(all.file) === "plumbing"
        ) {
          report(source.file, {
            start: statement.source.start,
            end: statement.source.end,
            message: `${all.path} has @internal exports, so a public module must not export all of it: a game could import what is internal. Export its public names one by one.`,
          });
        }
        continue;
      }
      if (statement.type === "ExportDefaultDeclaration") {
        if (statement.declaration.type === "Identifier") {
          for (const internal of referredBy(
            sources,
            source,
            statement.declaration.name
          )) {
            reexporting(internal, statement.declaration);
          }
        }
        continue;
      }
      for (const specifier of statement.specifiers) {
        for (const internal of reexported(source, statement, specifier)) {
          reexporting(internal, specifier.local);
        }
      }
      for (const type of publicTypes(source, statement)) {
        referencesIn(sources, source, type, (internals, name) => {
          for (const internal of internals) {
            report(source.file, {
              start: name.start,
              end: name.end,
              message: `${internal.name} is @internal, but this public signature names it, so a game's types reach it. Make it a public export with a doc comment, or keep it out of the signature.`,
            });
          }
        });
      }
    }
    for (const internals of source.internals.values()) {
      for (const internal of internals) {
        if (!internal.used) {
          report(source.file, {
            start: internal.start,
            end: internal.end,
            message: `${internal.name} is @internal, and no source of the packages uses it, so nothing needs it. Delete it, or, if a game needs it, make it public and give it a doc comment.`,
          });
        }
      }
    }
  }
  analyses.set(cwd, { stamp, problems });
  return problems;
};

/**
 * What is @internal stays out of what a game imports, as Effect's `no-unused-internal` rule
 * keeps it (packages/tools/oxc in Effect's repository), ported here: Effect's package is
 * private: an @internal export a public signature names, one a public module exports again, and
 * one no source uses. Beyond Effect's, no public export of an entry's own file, which a
 * package.json names by its `source` condition, has an @internal member, unless a symbol the file
 * doesn't export keys it: what a system yields has no member a game can call and must not. An
 * @internal export may stay in that file. A member keyed by a symbol no game can name only
 * carries types, and the site's reference leaves it out.
 * It reads the sources of every package, again whenever one has changed, since what it finds
 * in a file depends on the others. A test is no source, so what only a test uses is unused.
 * Like Effect's, it reads a signature that is written out: an export made by a call, such as
 * `wrap((q: Hidden) => q)` or `Effect.fn(...)`, can name an @internal type unseen.
 */
const noUnusedInternal: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "What is @internal is named by no public signature or export, is no member of an entry's public export, and is used by a source.",
    },
  },
  create: (context) => {
    const problems = analyze(context.cwd).get(context.filename) ?? [];
    return {
      Program: () => {
        for (const { start, end, message } of problems) {
          context.report({
            message,
            loc: {
              start: context.sourceCode.getLocFromIndex(start),
              end: context.sourceCode.getLocFromIndex(end),
            },
          });
        }
      },
    };
  },
};

/** The words of a name in PascalCase: "SceneShape" is Scene and Shape, "Transform2d" one word. */
const wordsOf = (name: string): readonly string[] =>
  name.match(/[A-Z][a-z0-9]*|[a-z0-9]+/gu) ?? [];

/** Whether the words of `name` hold the words of `module`, one after another. */
const repeats = (name: string, module: string): boolean => {
  const words = wordsOf(name);
  const own = wordsOf(module);
  return (
    name !== module &&
    own.length > 0 &&
    words.some((_, i) => own.every((word, j) => words[i + j] === word))
  );
};

/**
 * The namespace a game reads each export of a module after, by the module's file: its own
 * name, unless another module of its package gives the export again by name, as `Three` gives
 * what `Scene` and `Renderer` export.
 */
const namespaces = new Map<
  string,
  {
    readonly stamp: string;
    readonly readAs: ReadonlyMap<string, ReadonlyMap<string, string>>;
  }
>();

const readAsOf = (
  cwd: string
): ReadonlyMap<string, ReadonlyMap<string, string>> => {
  const modules = workspacesOf(cwd)
    .flatMap((workspace) => [...workspace.entries])
    .filter((file) => existsSync(file) && /^[A-Z]/u.test(basename(file)));
  const stamp = modules
    .map((file) => `${file}@${statSync(file).mtimeMs}`)
    .join("\n");
  const known = namespaces.get(cwd);
  if (known?.stamp === stamp) {
    return known.readAs;
  }
  const readAs = new Map<string, Map<string, string>>();
  for (const file of modules) {
    const { program } = parseSync(file, readFileSync(file, "utf8"));
    for (const statement of program.body) {
      if (
        statement.type !== "ExportNamedDeclaration" ||
        statement.source === null
      ) {
        continue;
      }
      const from = resolveFile(join(dirname(file), statement.source.value));
      if (from === undefined) {
        continue;
      }
      const names = readAs.get(from) ?? new Map<string, string>();
      for (const specifier of statement.specifiers) {
        names.set(nameOfSpecifier(specifier.local), basename(file, ".ts"));
      }
      readAs.set(from, names);
    }
  }
  namespaces.set(cwd, { stamp, readAs });
  return readAs;
};

/** The tag of a class that extends `Data.TaggedError("Tag")` or `Schema.TaggedError<C>()("Tag", ...)`. */
const tagOf = (superClass: unknown): string | undefined => {
  let call: unknown = superClass;
  while (field(call, "type") === "CallExpression") {
    const callee = field(call, "callee");
    const named =
      field(callee, "type") === "MemberExpression"
        ? field(field(callee, "property"), "name")
        : field(callee, "type") === "CallExpression"
          ? field(field(field(callee, "callee"), "property"), "name")
          : undefined;
    const first: unknown = (
      field(call, "arguments") as unknown[] | undefined
    )?.[0];
    if (
      typeof named === "string" &&
      /^Tagged(?:Error|ErrorClass)$/u.test(named) &&
      field(first, "type") === "Literal" &&
      typeof field(first, "value") === "string"
    ) {
      return field(first, "value") as string;
    }
    call = callee;
  }
  return undefined;
};

/**
 * What an error's tag begins with: the namespace a game reads its class after. Where another
 * entry of the package has a file of the same name, the one in a folder goes after its folder
 * too, as `Net/Message.ts` is "NetMessage" beside `Message.ts`, so the two share no tag.
 */
const tagged = (
  file: string,
  namespace: string,
  entries: ReadonlySet<string>
): string => {
  const folder = basename(dirname(file));
  const shared = [...entries].some(
    (other) => other !== file && basename(other) === basename(file)
  );
  return shared && folder !== "src" ? `${folder}${namespace}` : namespace;
};

/**
 * The names of a module's types and errors, as modules.md says them: a type is named for what
 * it is after the namespace a game reads it after, which it does not repeat, and an error's tag
 * is that namespace and its class together.
 */
const names: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "A module's types do not repeat its name, and an error's tag is its module's name and its class's.",
    },
  },
  create: (context) => {
    const file = context.filename;
    const module = basename(file, ".ts");
    const dir = /^(.*\/packages\/[^/]+)\/src\//u.exec(file)?.[1];
    const workspace = dir === undefined ? undefined : workspaceOf(dir);
    if (
      workspace === undefined ||
      !workspace.entries.has(file) ||
      !/^[A-Z]/u.test(module)
    ) {
      return {};
    }
    const readAs = readAsOf(context.cwd).get(file);
    return {
      ExportNamedDeclaration: (node) => {
        const { declaration } = node;
        if (
          declaration?.type !== "TSInterfaceDeclaration" &&
          declaration?.type !== "TSTypeAliasDeclaration" &&
          declaration?.type !== "ClassDeclaration"
        ) {
          return;
        }
        const id = declaration.id;
        if (id?.type !== "Identifier") {
          return;
        }
        const name = id.name;
        const namespace = readAs?.get(name) ?? module;
        if (repeats(name, namespace)) {
          context.report({
            node: id,
            message: `${name} repeats ${namespace}, the namespace a game reads it after: ${namespace}.${name}. Name it for what it is after the namespace, and the module's main type ${namespace}.${namespace}, as modules.md says.`,
          });
        }
        if (declaration.type !== "ClassDeclaration") {
          return;
        }
        const tag = tagOf(declaration.superClass);
        const wanted = `${tagged(file, namespace, workspace.entries)}${name}`;
        if (tag !== undefined && tag !== wanted) {
          context.report({
            node: id,
            message: `${name}'s tag is "${tag}". An error's tag is its namespace and its class together, "${wanted}": Effect.catchTag takes the tag, so two errors of one bare tag from two modules would be caught as one.`,
          });
        }
      },
    };
  },
};

/**
 * Whether a specifier, imported by the file `from` of the workspace at `cwd`, names a module of
 * the packages, or an entry that gives them: `../Event.ts`, `arcadekit/Query` and `arcadekit`.
 * A relative one names a module when it leads to an entry whose file is PascalCase, so not to a
 * file that is no entry, such as `./SystemBuild.ts`. Nor does the storage core,
 * `arcadekit/Ecs`.
 */
const ofAModule = (specifier: string, from: string, cwd: string): boolean => {
  if (!specifier.startsWith(".")) {
    return (
      /^(?:arcadekit|@arcadekit\/three)(?:\/|$)/u.test(specifier) &&
      specifier !== "arcadekit/Ecs"
    );
  }
  const file = resolveFile(join(dirname(from), specifier));
  return (
    file !== undefined &&
    /^[A-Z]/u.test(basename(file)) &&
    workspacesOf(cwd).some(({ entries }) => entries.has(file))
  );
};

const noRenamedImport: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "A named import from a module of the packages keeps the name the module gives it.",
    },
  },
  create: (context) => ({
    ImportDeclaration: (node) => {
      if (
        !ofAModule(
          node.source.value,
          resolvePath(context.cwd, context.filename),
          context.cwd
        )
      ) {
        return;
      }
      for (const specifier of node.specifiers) {
        if (specifier.type !== "ImportSpecifier") {
          continue;
        }
        const imported =
          specifier.imported.type === "Identifier"
            ? specifier.imported.name
            : specifier.imported.value;
        if (imported !== specifier.local.name) {
          context.report({
            node: specifier,
            message: `${imported} is imported from "${node.source.value}" as ${specifier.local.name}. An import keeps the name its module gives it, so that a search for ${imported} finds every file that uses it. Import it as ${imported}. Where that name is taken, or is a word no variable can have, as Query's with is, import the module whole with import * as, and read the name after it.`,
          });
        }
      }
    },
  }),
};

/** `Action.define` for `Action.define(...)`: the name of a call to a member of a namespace. */
const dottedName = (callee: Callee): string | undefined =>
  callee.type === "MemberExpression" &&
  !callee.computed &&
  callee.object.type === "Identifier" &&
  callee.property.type === "Identifier"
    ? `${callee.object.name}.${callee.property.name}`
    : undefined;

/** What each definer defines with no payload, and how a game then issues it, with none. */
const withNone = new Map([
  [
    "Action.define",
    'Action.define("duel/Pass"), dispatched as app.dispatch(Pass)',
  ],
  ["Event.define", 'Event.define("game/Started"), emitted as emit()'],
  ["Message.define", 'Message.define("game/Ended"), emitted as emit()'],
]);

const noEmptyPayload: Rule = {
  meta: {
    type: "suggestion",
    docs: {
      description:
        "An action, an event or a message with no payload is defined with no schema, not with Schema.Struct({}).",
    },
  },
  create: (context) => ({
    CallExpression: (node) => {
      const name = dottedName(node.callee);
      const none = name === undefined ? undefined : withNone.get(name);
      const [, second] = node.arguments;
      const options =
        name === "Action.define" && second?.type === "ObjectExpression"
          ? second
          : undefined;
      const payload =
        name === "Action.define"
          ? options?.properties
              .filter((property) => property.type === "Property")
              .find(
                (property) =>
                  property.key.type === "Identifier" &&
                  property.key.name === "payload"
              )?.value
          : second;
      if (
        none === undefined ||
        payload?.type !== "CallExpression" ||
        dottedName(payload.callee) !== "Schema.Struct" ||
        payload.arguments.length !== 1 ||
        payload.arguments[0]?.type !== "ObjectExpression" ||
        payload.arguments[0].properties.length > 0
      ) {
        return;
      }
      context.report({
        node: payload,
        message: `Schema.Struct({}) is a payload with nothing in it, which every call must still give as {}. ${
          options === undefined || options.properties.length === 1
            ? `Give no schema: ${none}.`
            : `Leave out the payload: Action.define("duel/Pass", { error }), dispatched as app.dispatch(Pass).`
        }`,
      });
    },
  }),
};

/** Where a file of src/ goes, by its subject. */
const goesBy =
  "A file goes by its subject: beside the module it serves, named after it, as src/ReplayLayout.ts is; in its module's folder, as src/App/Loop.ts and src/Net/peer.ts are; or in src/Util/ when it has no subject. The exports map, not a folder, keeps a file out of a game's reach.";

/** Whether a module exports a type or a class of this name where it declares it, as `names` reads one. */
const exportsType = (program: NodeOf<"Program">, name: string): boolean =>
  program.body.some(
    (statement) =>
      statement.type === "ExportNamedDeclaration" &&
      /^(?:TSInterface|TSTypeAlias|Class)Declaration$/u.test(
        statement.declaration?.type ?? ""
      ) &&
      field(field(statement.declaration, "id"), "name") === name
  );

/**
 * The layout of the packages' source: no folder named internal and no file
 * internal.ts, every folder of src/ PascalCase, Util/ flat, a companion folder
 * (App/ beside App.ts) has no index.ts unless that index is an entry, a file in
 * such a companion folder does not repeat the folder's name as a prefix, and a
 * file in a folder of src/ is PascalCase when it exports a type or class of its
 * own name, camelCase when it exports none. An entry is a module, and PascalCase
 * whatever it exports, as src/Net/Relay.ts is.
 */
const layout: Rule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "No source is in a folder named internal or named internal.ts, every folder of src/ is PascalCase, Util/ is flat, a companion folder has no non-entry index.ts and no folder-name prefix on its files, and a file in a folder is named after a type or a class it exports exactly when it exports one.",
    },
  },
  create: (context) => {
    const source = sourceOf(context.filename);
    if (source === undefined) {
      return {};
    }
    const { file } = source;
    const folders = file.split("/").slice(1, -1);
    const name = basename(file, ".ts");
    const unlike = folders.find(
      (folder) => !/^[A-Z][A-Za-z0-9]*$/u.test(folder)
    );
    const problem = folders.includes("internal")
      ? `${file} is in a folder named internal.`
      : name === "internal"
        ? `${file} is named internal.ts.`
        : folders[0] === "Util" && folders.length > 1
          ? `${file} is under Util/${folders[1]}/, but Util/ is flat: every file with no subject of its own sits directly in Util/.`
          : unlike === undefined
            ? undefined
            : `${file} is in ${unlike}/, a folder of src/ whose name is not PascalCase, as Util/ and App/ are.`;
    return {
      Program: (node) => {
        if (problem !== undefined) {
          context.report({ node, message: `${problem} ${goesBy}` });
          return;
        }
        const filename = resolvePath(context.cwd, context.filename);
        const workspaces = workspacesOf(context.cwd);
        const isEntry = workspaces.some(({ entries }) => entries.has(filename));
        if (
          name === "index" &&
          folders.length === 1 &&
          !isEntry &&
          existsSync(
            resolvePath(
              context.cwd,
              dirname(filename),
              "..",
              `${folders[0]}.ts`
            )
          )
        ) {
          context.report({
            node,
            message: `${file} is index.ts of ${folders[0]}/, a companion folder beside ${folders[0]}.ts, but that index is not an entry of the package's exports. A companion folder has no index.ts; only an entry folder such as Net/ or Browser/ does. ${goesBy}`,
          });
          return;
        }
        if (folders.length === 1 && name !== "index") {
          const folder = folders[0]!;
          const companion = resolvePath(
            context.cwd,
            dirname(filename),
            "..",
            `${folder}.ts`
          );
          const folderIndex = resolvePath(
            context.cwd,
            dirname(filename),
            "index.ts"
          );
          const folderIsEntry = workspaces.some(({ entries }) =>
            entries.has(folderIndex)
          );
          if (
            existsSync(companion) &&
            !folderIsEntry &&
            name.startsWith(folder) &&
            name.length > folder.length
          ) {
            context.report({
              node,
              message: `${file} repeats ${folder}, the companion folder it sits in. A file there carries no ${folder} prefix: name it for what it is, as App/Loop.ts is, not App/AppLoop.ts. ${goesBy}`,
            });
            return;
          }
        }
        if (folders.length === 0 || isEntry) {
          return;
        }
        const own = name.charAt(0).toUpperCase() + name.slice(1);
        const pascal = name === own;
        if (exportsType(node, own) !== pascal) {
          context.report({
            node,
            message: pascal
              ? `${file} exports no type or class named ${own}, so its name is camelCase: ${name.charAt(0).toLowerCase()}${name.slice(1)}.ts, as src/App/build.ts is. A file in a folder of src/ is PascalCase when it is named after a type or a class it exports.`
              : `${file} exports ${own}, a type or a class of its own name, so it is named after it: ${own}.ts, as src/App/Inbox.ts is.`,
          });
        }
      },
    };
  },
};

export default {
  meta: { name: "arcadekit" },
  rules: {
    "entry-imports": entryImports,
    "no-page": noPage,
    "no-code-from-text": noCodeFromText,
    "no-exponent": noExponent,
    "no-run-in-tests": noRunInTests,
    "no-dropped-exit": noDroppedExit,
    "no-dropped-fiber": noDroppedFiber,
    "top-level-classes": topLevelClasses,
    "no-outside-state": noOutsideState,
    "no-member-only-for-a-type": noMemberOnlyForAType,
    "id-casts": idCasts,
    "no-unused-internal": noUnusedInternal,
    names,
    "no-renamed-import": noRenamedImport,
    "no-empty-payload": noEmptyPayload,
    layout,
  },
};
