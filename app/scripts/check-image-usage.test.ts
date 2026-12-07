import { describe, expect, it } from 'vitest';
import { auditMdxImages, auditSourceAstroAssets, stripFencedCodeBlocks } from './check-image-usage.ts';

describe('auditMdxImages', () => {
  it('allows SiteImage for local assets and ignores fenced code examples', () => {
    const mdx = [
      "import SiteImage from '../../../components/SiteImage.astro';",
      "import shot from '../../../assets/tech/example/shot.png';",
      '',
      '<SiteImage src={shot} alt="Example" variant="inline" />',
      '',
      '```mdx',
      "import { Image } from 'astro:assets';",
      '<Image src={shot} alt="doc example" />',
      '<img src={shot.src} alt="doc example" />',
      '![example](../../../assets/tech/example/shot.png)',
      '```',
    ].join('\n');

    expect(auditMdxImages('src/content/docs/tech/example.mdx', mdx)).toEqual([]);
  });

  it('catches astro:assets Image and Picture usage (PR #143 regression)', () => {
    const prePr143 = [
      '---',
      'title: Building contextlint',
      '---',
      '',
      "import { Image } from 'astro:assets';",
      "import mcpImage from '../../../assets/tech/contextlint-introduction/mcp-en.png';",
      '',
      '<Image src={mcpImage} alt="Running contextlint via MCP" width={800} quality={80} />',
    ].join('\n');

    const violations = auditMdxImages('src/content/docs/tech/contextlint-introduction.mdx', prePr143);
    expect(violations.map((v) => ({ line: v.line, rule: v.rule }))).toEqual([
      { line: 5, rule: 'astro-assets-import' },
      { line: 8, rule: 'astro-image-tag' },
    ]);
    expect(violations.every((v) => v.message.includes('SiteImage'))).toBe(true);
  });

  it('catches Picture tags in MDX', () => {
    const mdx = [
      "import { Picture } from 'astro:assets';",
      '<Picture src={hero} alt="Hero" />',
    ].join('\n');

    const violations = auditMdxImages('src/content/docs/life/example.mdx', mdx);
    expect(violations.map((v) => v.rule)).toEqual(['astro-assets-import', 'astro-image-tag']);
  });

  it('catches raw img tags referencing imported assets or assets paths', () => {
    const mdx = [
      '<img src={shot.src} alt="via .src" />',
      '<img\n  src={shot}\n  alt="multiline"\n/>',
      '<img src="../../../assets/tech/example/shot.png" alt="relative asset" />',
    ].join('\n');

    const violations = auditMdxImages('src/content/docs/tech/example.mdx', mdx);
    expect(violations.map((v) => ({ line: v.line, rule: v.rule }))).toEqual([
      { line: 1, rule: 'raw-img-tag' },
      { line: 2, rule: 'raw-img-tag' },
      { line: 6, rule: 'raw-img-tag' },
    ]);
  });

  it('catches Markdown image syntax pointing to src/assets', () => {
    const mdx = '![Architecture](../../../assets/tech/example/diagram.png)';
    const violations = auditMdxImages('src/content/docs/tech/example.mdx', mdx);
    expect(violations).toEqual([
      {
        file: 'src/content/docs/tech/example.mdx',
        line: 1,
        rule: 'markdown-asset-image',
        message: expect.stringContaining('SiteImage'),
      },
    ]);
  });
});

describe('auditSourceAstroAssets', () => {
  it('allows SiteImage.astro to import Picture from astro:assets', () => {
    const source = "import { Picture } from 'astro:assets';";
    expect(auditSourceAstroAssets('src/components/SiteImage.astro', source)).toEqual([]);
  });

  it('rejects astro:assets imports in other Astro components', () => {
    const source = [
      '---',
      "import { Image } from 'astro:assets';",
      '---',
    ].join('\n');

    const violations = auditSourceAstroAssets('src/components/Other.astro', source);
    expect(violations).toEqual([
      {
        file: 'src/components/Other.astro',
        line: 2,
        rule: 'astro-assets-import',
        message: expect.stringContaining('SiteImage'),
      },
    ]);
  });
});

describe('stripFencedCodeBlocks', () => {
  it('preserves line numbers outside fenced blocks', () => {
    const input = ['a', '```ts', 'b', 'c', '```', 'd'].join('\n');
    expect(stripFencedCodeBlocks(input).split('\n')).toEqual(['a', '', '', '', '', 'd']);
  });
});
