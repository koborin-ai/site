import type { Root } from 'mdast';

type MdxJsxAttribute = {
  type: string;
  name?: string;
  value?: unknown;
};

type MdxJsxFlowNode = {
  type: 'mdxJsxFlowElement';
  name?: string;
  attributes?: MdxJsxAttribute[];
};

const MAX_LEADING_BLOCKS = 6;
const MAX_LEADING_HEADINGS = 2;
const IGNORED_NODE_TYPES = new Set(['mdxjsEsm', 'yaml', 'toml']);
const OVERRIDE_ATTRS = new Set(['priority', 'loading', 'fetchpriority']);

function hasAttr(node: MdxJsxFlowNode, name: string): boolean {
  return (node.attributes ?? []).some((attr) => attr.type === 'mdxJsxAttribute' && attr.name === name);
}

function stringAttr(node: MdxJsxFlowNode, name: string): string {
  const attr = (node.attributes ?? []).find((item) => item.type === 'mdxJsxAttribute' && item.name === name);
  return typeof attr?.value === 'string' ? attr.value : '';
}

function asLcpImageCandidate(node: { type: string }): MdxJsxFlowNode | null {
  if (node.type !== 'mdxJsxFlowElement') return null;
  const candidate = node as unknown as MdxJsxFlowNode;
  if (candidate.name === 'RichLinkCard') return hasAttr(candidate, 'image') ? candidate : null;
  if (candidate.name === 'SiteImage') {
    const classes = stringAttr(candidate, 'class').split(/\s+/);
    return !classes.includes('theme-light') && !classes.includes('theme-dark') ? candidate : null;
  }
  return null;
}

/**
 * Promotes the first above-the-fold image component (`RichLinkCard` with `image`
 * or `SiteImage`) in an MDX article to `priority`, leaving later and deep-page
 * images lazy.
 */
export function remarkLcpImage() {
  return (tree: Root) => {
    let blockCount = 0;
    let headingCount = 0;

    for (const node of tree.children) {
      if (IGNORED_NODE_TYPES.has(node.type)) continue;
      if (node.type === 'heading') headingCount += 1;
      if (blockCount >= MAX_LEADING_BLOCKS || headingCount >= MAX_LEADING_HEADINGS) break;

      const candidate = asLcpImageCandidate(node);
      if (candidate !== null) {
        const hasExplicit = (candidate.attributes ?? []).some(
          (attr) => attr.type === 'mdxJsxAttribute' && typeof attr.name === 'string' && OVERRIDE_ATTRS.has(attr.name),
        );
        if (!hasExplicit) {
          candidate.attributes = [...(candidate.attributes ?? []), { type: 'mdxJsxAttribute', name: 'priority', value: null }];
        }
        return;
      }

      blockCount += 1;
    }
  };
}
