import type { TabGroupLayoutNode } from './tab-types'

export type SplitDirection = Extract<TabGroupLayoutNode, { type: 'split' }>['direction']

// Why: rounding keeps a split, then a close, landing back on exactly the ratio it started from.
export function roundRatio(ratio: number): number {
  return Math.round(ratio * 1e6) / 1e6
}

/** Panes a node contributes along `direction`: nested same-direction splits count each pane. */
function paneCount(node: TabGroupLayoutNode, direction: SplitDirection): number {
  return node.type === 'split' && node.direction === direction
    ? paneCount(node.first, direction) + paneCount(node.second, direction)
    : 1
}

function evenRun(node: TabGroupLayoutNode, direction: SplitDirection): TabGroupLayoutNode {
  if (node.type !== 'split' || node.direction !== direction) {
    return node
  }
  const first = paneCount(node.first, direction)
  return {
    ...node,
    first: evenRun(node.first, direction),
    second: evenRun(node.second, direction),
    ratio: roundRatio(first / (first + paneCount(node.second, direction)))
  }
}

function replaceNode(
  root: TabGroupLayoutNode,
  target: TabGroupLayoutNode,
  replacement: TabGroupLayoutNode
): TabGroupLayoutNode {
  if (root === target) {
    return replacement
  }
  if (root.type === 'leaf') {
    return root
  }
  return {
    ...root,
    first: replaceNode(root.first, target, replacement),
    second: replaceNode(root.second, target, replacement)
  }
}

/**
 * Sizes every pane in the row or column that holds `groupId` equally, so a new split shares the
 * space with its neighbours instead of halving one of them. Perpendicular branches keep their sizes.
 */
export function distributeTabGroupSplit(
  root: TabGroupLayoutNode,
  groupId: string
): TabGroupLayoutNode {
  const ancestors: Extract<TabGroupLayoutNode, { type: 'split' }>[] = []
  const findPath = (node: TabGroupLayoutNode): boolean => {
    if (node.type === 'leaf') {
      return node.groupId === groupId
    }
    ancestors.push(node)
    if (findPath(node.first) || findPath(node.second)) {
      return true
    }
    ancestors.pop()
    return false
  }
  const parent = findPath(root) ? ancestors.at(-1) : undefined
  if (!parent) {
    return root
  }
  let top = ancestors.length - 1
  while (top > 0 && ancestors[top - 1]!.direction === parent.direction) {
    top--
  }
  const runRoot = ancestors[top]!
  return replaceNode(root, runRoot, evenRun(runRoot, parent.direction))
}
