// Shared node-tree utilities for writer, layout, and editor.

/** Expand top-level nodes into reading order, including heading.children. */
export function flattenNodes(nodes) {
  const out = [];
  const walk = (list) => {
    for (const n of list) {
      out.push(n);
      if (n.type === "heading" && Array.isArray(n.children)) walk(n.children);
      if (n.type === "figure" && n.content) walk([n.content]);
    }
  };
  walk(nodes || []);
  return out;
}

/** Walk every node (top-level, heading children, figure content). */
export function walkNodes(nodes, fn) {
  const walk = (list, parent) => {
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      fn(n, parent, list, i);
      if (n.type === "heading" && Array.isArray(n.children)) walk(n.children, n);
      if (n.type === "figure" && n.content) walk([n.content], n);
    }
  };
  walk(nodes || [], null);
}

export function hasTablesProfile(profile) {
  return profile === "FXD-Tables";
}
