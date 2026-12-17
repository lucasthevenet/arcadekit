// Only the Fabric UIManager is simulated. The package creates the real NativeHost,
// builds the native shadow tree and processes the synthesized touch sequence.
import { strict as assert } from "node:assert"
import type { UIManager } from "@effect/ui-native/NativeHost"

type Node = {
  kind: string
  handle: unknown
  props: Record<string, unknown>
  children: Node[]
}

function flatten(nodes: Node[]): Node[] {
  return nodes.flatMap(node => [node, ...flatten(node.children)])
}

export function fabricDouble() {
  let children: Node[] = []
  let deliver: Parameters<UIManager["registerEventHandler"]>[0] = () => assert.fail()
  let commits = 0
  const clone = (input: unknown, updates: object, clear: boolean) => {
    const node = input as Node
    return { ...node, props: { ...node.props, ...updates }, children: clear ? [] : node.children }
  }
  const ui: UIManager = {
    createNode: (_tag, kind, _root, props, handle) => ({
      kind, handle, props: { ...props }, children: []
    }),
    cloneNodeWithNewProps: (node, props) => clone(node, props, false),
    cloneNodeWithNewChildren: node => clone(node, {}, true),
    cloneNodeWithNewChildrenAndProps: (node, props) => clone(node, props, true),
    appendChild: (parent, child) => (parent as Node).children.push(child as Node),
    createChildSet: () => [],
    appendChildToSet: (set, child) => (set as Node[]).push(child as Node),
    completeRoot: (_, set) => {
      children = set as Node[]
      commits++
    },
    registerEventHandler: callback => { deliver = callback },
    getBoundingClientRect: () => [0, 0, 100, 50],
    sendAccessibilityEvent: () => {},
    setIsJSResponder: () => {},
    dispatchCommand: () => assert.fail("Unexpected imperative UI command"),
    configureNextLayoutAnimation: () => assert.fail("Unexpected animation")
  }
  return {
    ui,
    get commits() { return commits },
    get nodes() { return flatten(children) },
    text() {
      return this.nodes.filter(n => n.kind === "RCTRawText").map(n => n.props.text).join(" ")
    },
    press(label: string) {
      const button = this.nodes.find(n => n.kind === "RCTView" && n.props.accessibilityLabel === label)
      assert.ok(button, "Missing native control " + label)
      const touch = { pageX: 5, pageY: 5 }
      deliver(button.handle, "topTouchStart", { touches: [touch] })
      deliver(button.handle, "topTouchEnd", { touches: [], changedTouches: [touch] })
    }
  }
}
