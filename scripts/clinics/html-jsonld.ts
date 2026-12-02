import { parse, type DefaultTreeAdapterTypes } from 'parse5';

const MAX_SCRIPTS = 16;
const MAX_NODES = 16000;
const MAX_DEPTH = 128;

export function parseStructuredJson(raw: string): unknown {
  const parsed: unknown = JSON.parse(raw);
  const containers: (Set<string> | null)[] = [];
  // JSON.parse validates the grammar. Inspect its original tokens for depth and duplicate keys.
  for (const token of raw.matchAll(/("(?:[^"\\]|\\[\s\S])*")(\s*:)?|[{}\[\]]/g)) {
    if (token[0] === '{' || token[0] === '[') {
      if (containers.length >= MAX_DEPTH) throw Error('json_depth_limit');
      containers.push(token[0] === '{' ? new Set<string>() : null);
    } else if (token[0] === '}' || token[0] === ']') {
      containers.pop();
    } else if (token[2]) {
      const keys = containers.at(-1)!;
      const key: string = JSON.parse(token[1]);
      if (keys?.has(key)) throw Error('duplicate_json_key');
      keys?.add(key);
    }
  }
  return parsed;
}

type ContactBlock = { addresses: string[]; links: string[] };
const attr = (node: DefaultTreeAdapterTypes.Element, name: string) =>
  node.attrs.find(a => a.name === name && !a.namespace)?.value;
const plainText = (node: DefaultTreeAdapterTypes.Element): string | null =>
  node.childNodes.every(child => child.nodeName === '#text')
    ? node.childNodes.map(child => 'value' in child ? child.value : '').join('').trim()
    : null;

/** Inert, bounded HTML5 parse. Only one explicit contact block can supply
 * fallback candidates. Scripts, foreign content and hidden markup supply none. */
export function extractHtml(html: string): { documents: unknown[]; contactBlock: ContactBlock | null } {
  if (html.length > 262144) throw Error('html_size_limit');
  const root = parse(html, { scriptingEnabled: true });
  const stack: { node: DefaultTreeAdapterTypes.Node; depth: number }[] = [{ node: root, depth: 0 }];
  const documents: unknown[] = [];
  let contactBlock: ContactBlock | null = null;
  let addressBlocks = 0;
  let visited = 0;
  while (stack.length) {
    const { node, depth } = stack.pop()!;
    if (++visited > MAX_NODES || depth > MAX_DEPTH) throw Error('html_tree_limit');
    if ('tagName' in node) {
      if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || node.tagName === 'template' || node.tagName === 'noscript') continue;
      if (node.tagName === 'script') {
        if (attr(node, 'type')?.trim().toLowerCase() !== 'application/ld+json' || attr(node, 'src') !== undefined) continue;
        if (documents.length >= MAX_SCRIPTS) throw Error('jsonld_script_limit');
        documents.push(parseStructuredJson(plainText(node) ?? ''));
        continue;
      }
      if (attr(node, 'hidden') !== undefined || attr(node, 'inert') !== undefined ||
        attr(node, 'style') !== undefined || attr(node, 'aria-hidden')?.trim().toLowerCase() === 'true') continue;
      if (node.tagName === 'address' && ++addressBlocks === 1) {
        contactBlock = { addresses: [], links: [] };
        for (const child of node.childNodes) {
          if (child.nodeName === '#comment' || ('value' in child && !child.value.trim())) continue;
          if (!('tagName' in child) || child.namespaceURI !== node.namespaceURI ||
            !['p', 'a'].includes(child.tagName) || child.attrs.some(a => a.name !== 'href') || !plainText(child)) {
            contactBlock = null;
            break;
          }
          if (child.tagName === 'p') {
            const value = plainText(child);
            if (value) contactBlock.addresses.push(value);
          } else if (child.tagName === 'a') {
            const href = attr(child, 'href');
            if (href && plainText(child)) contactBlock.links.push(href);
          }
        }
        if (contactBlock && contactBlock.links.length > 32) contactBlock = null;
      }
    }
    if ('childNodes' in node) {
      if (visited + stack.length + node.childNodes.length > MAX_NODES) throw Error('html_tree_limit');
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push({ node: node.childNodes[i], depth: depth + 1 });
    }
  }
  return { documents, contactBlock: addressBlocks === 1 ? contactBlock : null };
}

export function extractJsonLd(html: string): unknown[] {
  return extractHtml(html).documents;
}
