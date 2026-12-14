import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auditLocalePairs,
  countSiteVideos,
  extractAssetImports,
  extractSiteImageVariants,
  parseFrontmatter,
  type DocEntry,
} from './locale-parity';

const DOCS_DIR = fileURLToPath(new URL('../content/docs', import.meta.url));

function loadRepoDocs(): DocEntry[] {
  const files = globSync('**/*.{md,mdx}', { cwd: DOCS_DIR }).toSorted();
  return files.map((file) => ({
    path: file.replaceAll('\\', '/'),
    source: readFileSync(path.join(DOCS_DIR, file), 'utf8'),
  }));
}

function doc(frontmatter: string, body = ''): string {
  return `---\n${frontmatter}\n---\n${body}`;
}

describe('locale parity across repository docs', () => {
  it('keeps every en and ja doc paired with matching frontmatter, assets, and media components', () => {
    const entries = loadRepoDocs();
    expect(entries.length).toBeGreaterThanOrEqual(38);
    expect(auditLocalePairs(entries)).toEqual([]);
  });
});

describe('auditLocalePairs', () => {
  it('fails when a ja post has no matching en post or the reverse', () => {
    const entries: DocEntry[] = [
      { path: 'ja/life/only-ja.mdx', source: doc('title: JA\ndescription: JA\npublishedAt: 2026-12-13') },
      { path: 'life/only-en.mdx', source: doc('title: EN\ndescription: EN\npublishedAt: 2026-12-13') },
    ];

    expect(auditLocalePairs(entries).map((v) => ({ pair: v.pair, rule: v.rule }))).toEqual([
      { pair: 'life/only-en.mdx', rule: 'missing-ja' },
      { pair: 'life/only-ja.mdx', rule: 'missing-en' },
    ]);
  });

  it('fails when frontmatter keys or shared metadata drift between locales', () => {
    const entries: DocEntry[] = [
      {
        path: 'life/post.mdx',
        source: doc('title: EN Title\ndescription: EN Desc\npublishedAt: 2026-12-13\ndraft: true'),
      },
      {
        path: 'ja/life/post.mdx',
        source: doc('title: JA Title\ndescription: JA Desc\npublishedAt: 2026-12-14'),
      },
    ];

    expect(auditLocalePairs(entries).map((v) => v.rule)).toEqual(['frontmatter-keys', 'frontmatter-value']);
  });

  it('fails when imported assets or SiteVideo embeds drift between locales', () => {
    const enBody = [
      "import SiteImage from '../../../components/SiteImage.astro';",
      "import email from '../../../assets/life/post/email.png';",
      '<SiteImage src={email} alt="email" variant="inline-compact" />',
    ].join('\n');
    const jaBody = [
      "import SiteImage from '../../../../components/SiteImage.astro';",
      "import SiteVideo from '../../../../components/SiteVideo.astro';",
      "import email from '../../../../assets/life/post/email.png';",
      "import poster from '../../../../assets/life/post/clip-poster.jpg';",
      "import video from '../../../../assets/life/post/clip.mp4';",
      '<SiteImage src={email} alt="メール" variant="inline-compact" />',
      '<SiteVideo src={video} poster={poster} ariaLabel="動画" />',
    ].join('\n');

    const entries: DocEntry[] = [
      { path: 'life/post.mdx', source: doc('title: EN\ndescription: EN\npublishedAt: 2026-12-13', enBody) },
      { path: 'ja/life/post.mdx', source: doc('title: JA\ndescription: JA\npublishedAt: 2026-12-13', jaBody) },
    ];

    expect(auditLocalePairs(entries).map((v) => v.rule)).toEqual(['assets-mismatch', 'site-video-count']);
  });

  it('fails when SiteImage variants drift between locales', () => {
    const enBody = [
      "import email from '../../../assets/life/post/email.png';",
      '<SiteImage src={email} alt="a > b" variant="inline-compact" />',
    ].join('\n');
    const jaBody = [
      "import email from '../../../../assets/life/post/email.png';",
      '<SiteImage src={email} alt="メール" variant="inline" />',
    ].join('\n');

    const entries: DocEntry[] = [
      { path: 'life/post.mdx', source: doc('title: EN\ndescription: EN\npublishedAt: 2026-12-13', enBody) },
      { path: 'ja/life/post.mdx', source: doc('title: JA\ndescription: JA\npublishedAt: 2026-12-13', jaBody) },
    ];

    expect(auditLocalePairs(entries).map((v) => v.rule)).toEqual(['site-image-variants']);
  });

  it('allows matching -en/-ja localized assets and catches swapped locale suffixes', () => {
    const matched: DocEntry[] = [
      {
        path: 'tech/tool.mdx',
        source: doc(
          'title: EN\ndescription: EN\npublishedAt: 2026-12-13',
          "import shot from '../../../assets/tech/tool/mcp-en.png';",
        ),
      },
      {
        path: 'ja/tech/tool.mdx',
        source: doc(
          'title: JA\ndescription: JA\npublishedAt: 2026-12-13',
          "import shot from '../../../../assets/tech/tool/mcp-ja.png';",
        ),
      },
    ];
    expect(auditLocalePairs(matched)).toEqual([]);

    const swapped: DocEntry[] = [
      {
        path: 'tech/tool.mdx',
        source: doc(
          'title: EN\ndescription: EN\npublishedAt: 2026-12-13',
          "import shot from '../../../assets/tech/tool/mcp-ja.png';",
        ),
      },
      {
        path: 'ja/tech/tool.mdx',
        source: doc(
          'title: JA\ndescription: JA\npublishedAt: 2026-12-13',
          "import shot from '../../../../assets/tech/tool/mcp-ja.png';",
        ),
      },
    ];
    expect(auditLocalePairs(swapped).map((v) => v.rule)).toEqual(['assets-mismatch']);
  });

  it('ignores fenced code blocks and comments when scanning imports and media components', () => {
    const body = [
      '```mdx',
      "import fake from '../../../assets/fake.png';",
      '<SiteImage src={fake} alt="doc" variant="inline" />',
      '<SiteVideo src={fake} poster={fake} />',
      '```',
      '<!-- <SiteImage src={fake} alt="comment" variant="card" /> -->',
      '{/* <SiteVideo src={fake} poster={fake} /> */}',
    ].join('\n');

    expect(extractAssetImports(body, 'en')).toEqual([]);
    expect(extractSiteImageVariants(body)).toEqual([]);
    expect(countSiteVideos(body)).toBe(0);
  });

  it('reports missing frontmatter cleanly', () => {
    const entries: DocEntry[] = [
      { path: 'life/broken.mdx', source: 'no frontmatter here' },
      { path: 'ja/life/broken.mdx', source: doc('title: JA\ndescription: JA') },
    ];

    expect(parseFrontmatter('no frontmatter here')).toBeNull();
    expect(auditLocalePairs(entries).map((v) => v.rule)).toEqual(['missing-frontmatter']);
  });
});
