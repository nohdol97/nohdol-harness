import type { RNode } from "./render";

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#x27;": "'", "&#39;": "'" };
const decode = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (m) => ENTITIES[m]);
const RESERVED = new Set(["data-rn", "data-testid", "aria-label", "data-role", "aria-disabled", "style", "data-k"]);

function parseStyle(css: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const decl of css.split(";")) {
    const i = decl.indexOf(":");
    if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
  }
  return out;
}

function node(tag: string, attrText: string): RNode {
  const all: Record<string, string> = {};
  for (const m of attrText.matchAll(/([\w:-]+)="([^"]*)"/g)) all[m[1]] = decode(m[2]);
  const attrs: Record<string, string> = {};
  for (const [k, v] of Object.entries(all)) if (!RESERVED.has(k)) attrs[k] = v;
  return {
    type: all["data-rn"] ?? tag, testID: all["data-testid"] ?? null, label: all["aria-label"] ?? null, role: all["data-role"] ?? null,
    disabled: all["aria-disabled"] === "true", style: parseStyle(all.style ?? ""), attrs, text: "", children: [],
    key: all["data-k"] === undefined ? null : Number(all["data-k"]),
  };
}

/** The markup the host double emits, as a tree under a synthetic `Root` node (a screen may render siblings). */
export function parseTree(html: string): RNode {
  const root = node("root", 'data-rn="Root"');
  const stack = [root];
  for (const m of html.matchAll(/<(\/)?(div|span|i)((?:\s[^>]*)?)>|([^<]+)/g)) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) {
      for (const n of stack) n.text += decode(m[4]);
    } else if (m[1]) {
      stack.pop();
    } else {
      const child = node(m[2], m[3]);
      top.children.push(child);
      stack.push(child);
    }
  }
  return root;
}
