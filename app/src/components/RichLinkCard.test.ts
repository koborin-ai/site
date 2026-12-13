import { globSync, readFileSync } from 'node:fs';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it, vi } from 'vitest';
import aeronDeskPhoto from '../assets/life/broadening-my-shoulders/x-my-new-gear-2024-05-12.webp';
import RichLinkCard from './RichLinkCard.astro';

const DOCS_DIR = new URL('../content/docs/', import.meta.url);

function stripFencedCodeBlocks(source: string): string {
  const lines = source.split('\n');
  let fenceChar: string | null = null;
  let fenceLength = 0;

  return lines
    .map((line) => {
      const match = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceChar === null) {
        if (match !== null) {
          fenceChar = match[1][0];
          fenceLength = match[1].length;
          return '';
        }
        return line;
      }
      if (match !== null && match[1][0] === fenceChar && match[1].length >= fenceLength && match[2].trim() === '') {
        fenceChar = null;
        fenceLength = 0;
      }
      return '';
    })
    .join('\n');
}

function findIncompleteRichLinkCards(source: string): string[] {
  const missing: string[] = [];
  for (const match of stripFencedCodeBlocks(source).matchAll(/<RichLinkCard\b([\s\S]*?)\/>/g)) {
    const attrs = match[1] ?? '';
    const hasTitle = /\btitle=(["'])(?:(?!\1)[\s\S])*?\S(?:(?!\1)[\s\S])*?\1/.test(attrs);
    const hasDescription = /\bdescription=(["'])(?:(?!\1)[\s\S])*?\S(?:(?!\1)[\s\S])*?\1/.test(attrs);
    if (!hasTitle || !hasDescription) {
      missing.push(match[0].replace(/\s+/g, ' '));
    }
  }
  return missing;
}

describe('RichLinkCard', () => {
  it('renders external cards without fetching remote Open Graph metadata', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const container = await AstroContainer.create();
      const html = await container.renderToString(RichLinkCard, {
        props: {
          href: 'https://github.com/koborin-ai/site',
          title: 'site',
          description: 'Personal site and technical garden.',
        },
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain('>site<');
      expect(html).toContain('>Personal site and technical garden.<');
      expect(html).toContain('github.com');
      expect(html).not.toContain('has-image');
      expect(html).not.toContain('<picture');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('renders an optimized SiteImage thumbnail when image is provided', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(RichLinkCard, {
      props: {
        href: 'https://x.com/fender_kn/status/1789496151378710743',
        title: 'my new gear… — Nozomi Koborinai (@fender_kn)',
        description: 'X post from when the Aeron Chair Remastered arrived (May 12, 2024).',
        image: aeronDeskPhoto,
        imageAlt: 'My desk the day the Aeron arrived',
      },
    });

    expect(html).toContain('has-image');
    expect(html).toContain('<picture');
    expect(html).toContain('alt="My desk the day the Aeron arrived"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('fetchpriority="auto"');
    expect(html).toContain('x.com');
  });

  it('forwards priority to SiteImage for above-the-fold thumbnails', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(RichLinkCard, {
      props: {
        href: 'https://x.com/fender_kn/status/1789496151378710743',
        title: 'my new gear… — Nozomi Koborinai (@fender_kn)',
        description: 'X post from when the Aeron Chair Remastered arrived (May 12, 2024).',
        image: aeronDeskPhoto,
        imageAlt: 'My desk the day the Aeron arrived',
        priority: true,
      },
    });

    expect(html).toContain('loading="eager"');
    expect(html).toContain('fetchpriority="high"');
    expect(html).toContain('decoding="async"');
  });

  it('supports relative internal links without target=_blank', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(RichLinkCard, {
      props: {
        href: '/blog/contextlint-introduction/',
        title: 'Building contextlint',
        description: 'A semantic linter for AI-era Markdown.',
      },
      request: new Request('https://koborin.ai/blog/contextlint-lsp-and-editor-integration/'),
    });

    expect(html).not.toContain('target="_blank"');
    expect(html).toContain('href="/blog/contextlint-introduction/"');
    expect(html).toContain('koborin.ai');
  });

  it.each([
    ['missing title and description', { href: 'https://example.com' }],
    ['blank title', { href: 'https://example.com', title: '   ', description: 'desc' }],
    ['blank description', { href: 'https://example.com', title: 'Title', description: '' }],
  ])('throws when %s', async (_label, props) => {
    const container = await AstroContainer.create();
    await expect(
      container.renderToString(RichLinkCard, { props: props as Record<string, unknown> }),
    ).rejects.toThrow(/requires non-empty title and description props/);
  });

  it('flags URL-only or incomplete RichLinkCard tags in MDX', () => {
    const mdx = [
      '<RichLinkCard href="https://example.com" />',
      '<RichLinkCard href="https://example.com" title="Only title" />',
      '<RichLinkCard href="https://example.com" title="Ok" description="Complete" />',
      '```mdx',
      '<RichLinkCard href="https://example.com" />',
      '```',
    ].join('\n');

    expect(findIncompleteRichLinkCards(mdx)).toEqual([
      '<RichLinkCard href="https://example.com" />',
      '<RichLinkCard href="https://example.com" title="Only title" />',
    ]);
  });

  it('requires every RichLinkCard in MDX (including drafts) to pass non-empty title and description', () => {
    const files = globSync('**/*.mdx', { cwd: DOCS_DIR }).toSorted();
    const missing: string[] = [];
    let total = 0;

    for (const file of files) {
      const source = readFileSync(new URL(file, DOCS_DIR), 'utf8');
      total += [...stripFencedCodeBlocks(source).matchAll(/<RichLinkCard\b[\s\S]*?\/>/g)].length;
      for (const hit of findIncompleteRichLinkCards(source)) {
        missing.push(`${file}: ${hit}`);
      }
    }

    expect(total).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
