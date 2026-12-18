// The Agents panel's visibility is authoritative when the layout has one.
export function nextInlineAgents(node, currentlyInline) {
  return node ? !node.hidden : !currentlyInline;
}
