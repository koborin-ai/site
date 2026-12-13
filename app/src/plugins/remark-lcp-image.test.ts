import type { Root } from 'mdast';
import { describe, expect, it } from 'vitest';
import { remarkLcpImage } from './remark-lcp-image';

type Attr = { type: string; name?: string; value?: unknown };
type Node = { type: string; name?: string; attributes?: Attr[]; children?: Node[] };

function run(tree: Node): void {
  remarkLcpImage()(tree as unknown as Root);
}

function jsx(name: string, attrs: Record<string, unknown> = {}): Node {
  return {
    type: 'mdxJsxFlowElement',
    name,
    attributes: Object.entries(attrs).map(([key, value]) => ({
      type: 'mdxJsxAttribute',
      name: key,
      value,
    })),
  };
}

function hasPriority(node: Node): boolean {
  return (node.attributes ?? []).some((attr) => attr.name === 'priority');
}

describe('remarkLcpImage', () => {
  it('promotes only the first leading RichLinkCard with an image and leaves later images lazy', () => {
    const cardWithImage = jsx('RichLinkCard', { href: 'https://example.com', image: { type: 'mdxJsxAttributeValueExpression' } });
    const laterImage = jsx('SiteImage', { variant: 'inline-compact' });
    const tree: Node = {
      type: 'root',
      children: [
        { type: 'mdxjsEsm' },
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph' },
        cardWithImage,
        { type: 'heading' },
        laterImage,
      ],
    };

    run(tree);

    expect(hasPriority(cardWithImage)).toBe(true);
    expect(hasPriority(laterImage)).toBe(false);
  });

  it('skips text-only RichLinkCard components and promotes a leading SiteImage', () => {
    const textCard = jsx('RichLinkCard', { href: 'https://example.com', title: 'T', description: 'D' });
    const heroImage = jsx('SiteImage', { variant: 'inline' });
    const tree: Node = {
      type: 'root',
      children: [{ type: 'paragraph' }, textCard, heroImage],
    };

    run(tree);

    expect(hasPriority(textCard)).toBe(false);
    expect(hasPriority(heroImage)).toBe(true);
  });

  it('does not promote images that appear below the opening blocks or after two headings', () => {
    const deepImage = jsx('SiteImage', { variant: 'inline' });
    const tree: Node = {
      type: 'root',
      children: [
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph' },
        { type: 'paragraph' },
        deepImage,
      ],
    };

    run(tree);

    expect(hasPriority(deepImage)).toBe(false);

    const afterHeadings = jsx('SiteImage', { variant: 'inline' });
    run({
      type: 'root',
      children: [{ type: 'heading' }, { type: 'paragraph' }, { type: 'heading' }, afterHeadings],
    });
    expect(hasPriority(afterHeadings)).toBe(false);
  });

  it('does not override explicit loading or fetchpriority attributes', () => {
    const explicitLazy = jsx('SiteImage', { variant: 'inline', loading: 'lazy' });
    const secondImage = jsx('SiteImage', { variant: 'inline' });

    run({ type: 'root', children: [explicitLazy, secondImage] });

    expect(hasPriority(explicitLazy)).toBe(false);
    expect(hasPriority(secondImage)).toBe(false);
  });

  it('does not promote theme-switched SiteImage elements', () => {
    const light = jsx('SiteImage', { variant: 'inline', class: 'theme-light' });
    const dark = jsx('SiteImage', { variant: 'inline', class: 'theme-dark' });

    run({ type: 'root', children: [light, dark] });

    expect(hasPriority(light)).toBe(false);
    expect(hasPriority(dark)).toBe(false);
  });
});
