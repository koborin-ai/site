import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import subsetFont from 'subset-font';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  WEIGHTS,
  auditBuiltJaFonts,
  charactersToText,
  codesInFont,
  collectCharacters,
  collectPageCharacters,
  decodeEntities,
  extractInlinedNotoFaces,
  fontFaceCss,
  inlineJaFontHtml,
  loadSourceFace,
  parseUnicodeRange,
  unicodeRange,
  verticalOverrides,
  woff2ToSfnt,
  type SourceFace,
} from './subset-noto-sans-jp.ts';

describe('Japanese font subset', () => {
  it('keeps the base kana set and a character that only the page uses', () => {
    const codes = new Set(collectCharacters(['<p>漢字</p>']));

    expect(codes.has('A'.codePointAt(0) ?? 0)).toBe(true);
    expect(codes.has('あ'.codePointAt(0) ?? 0)).toBe(true);
    expect(codes.has('ア'.codePointAt(0) ?? 0)).toBe(true);
    expect(codes.has('、'.codePointAt(0) ?? 0)).toBe(true);
    expect(codes.has('漢'.codePointAt(0) ?? 0)).toBe(true);
    expect(codes.has('龍'.codePointAt(0) ?? 0)).toBe(false);
  });

  it('reads numeric character references in lowercase and uppercase hex', () => {
    expect(decodeEntities('&#x6F22;&#X5B57;')).toBe('漢字');
    expect(collectCharacters(['&#x9F8D;']).includes('龍'.codePointAt(0) ?? 0)).toBe(true);
  });

  it('collects only visible non-ASCII characters for a per-page subset', () => {
    const html = '<head><style>.x{content:"龍"}</style><script>const s = "虎";</script></head><body><!-- 鶴 --><p>Hello 漢字&#x3002;</p></body>';
    const chars = collectPageCharacters(html).map((code) => String.fromCodePoint(code));

    expect(chars).toEqual(['。', '字', '漢']);
  });

  it('writes one optional face per weight and collapses neighbouring code points', () => {
    const css = fontFaceCss(
      [
        { weight: 400, href: '/fonts/noto-sans-jp-400-abcdef12.woff2' },
        { weight: 500, href: '/fonts/noto-sans-jp-500-abcdef12.woff2' },
      ],
      unicodeRange([0x41, 0x42, 0x44]),
    );

    expect(css).toContain('font-display: optional');
    expect(css).toContain('font-weight: 400');
    expect(css).toContain('font-weight: 500');
    expect(css).toContain('font-family: "Noto Sans JP"');
    expect(css).toContain('unicode-range: U+41-42, U+44');
    expect(css.match(/@font-face/g)).toHaveLength(2);
  });

  it('round-trips unicode-range strings and rejects malformed tokens', () => {
    const codes = [0x3001, 0x3002, 0x6f22];
    expect([...parseUnicodeRange(unicodeRange(codes))]).toEqual(codes);
    expect(() => parseUnicodeRange('')).toThrow();
    expect(() => parseUnicodeRange('U+3005-3001')).toThrow();
  });

  it('inlines the generated font stylesheet in place of the data-ja-font link', () => {
    const css = fontFaceCss(
      [{ weight: 400, href: '/fonts/noto-sans-jp-400-abcdef12.woff2' }],
      'U+3040-309F',
    );
    const html = '<head><link rel="stylesheet" href="/fonts/noto-sans-jp.css" data-ja-font></head>';
    const next = inlineJaFontHtml(html, css);
    expect(next).not.toContain('data-ja-font');
    expect(next).toContain('<style>@font-face{');
    expect(next).toContain('/fonts/noto-sans-jp-400-abcdef12.woff2');
  });

  it('extracts only Noto Sans JP faces and ignores Noto Sans JP Fallback', () => {
    const html = [
      '<style>@font-face{font-family:"Noto Sans JP Fallback";font-weight:400;font-display:swap;src:local("Hiragino Sans");unicode-range:U+3040-309F}</style>',
      inlineJaFontHtml(
        '<link rel="stylesheet" href="/fonts/noto-sans-jp.css" data-ja-font>',
        fontFaceCss([{ weight: 400, href: '/fonts/noto-sans-jp-400-abc.woff2' }], 'U+3042'),
      ),
    ].join('');

    expect(extractInlinedNotoFaces(html)).toEqual([
      {
        weight: 400,
        display: 'optional',
        href: '/fonts/noto-sans-jp-400-abc.woff2',
        unicodeRange: 'U+3042',
      },
    ]);
  });

  it('turns the source face metrics into the fallback overrides', () => {
    expect(verticalOverrides({ unitsPerEm: 1000, ascent: 1160, descent: -288, lineGap: 0 })).toEqual({
      ascent: '116%',
      descent: '28.8%',
      lineGap: '0%',
    });
  });
});

describe('auditBuiltJaFonts', () => {
  let sourceFaces: SourceFace[];

  beforeAll(async () => {
    sourceFaces = await Promise.all(WEIGHTS.map((weight) => loadSourceFace(weight)));
  }, 60_000);

  async function buildFixturePage(
    dir: string,
    pageText: string,
    subsetText: string,
    options?: {
      readonly cssOverride?: (css: string) => string;
      readonly extraLink?: string;
      readonly orphanFile?: string;
    },
  ): Promise<void> {
    const fontsDir = path.join(dir, 'fonts');
    await mkdir(path.join(dir, 'ja'), { recursive: true });
    await mkdir(fontsDir, { recursive: true });

    const subsetCodes = [...new Set([...subsetText].map((char) => char.codePointAt(0)!))]
      .filter((code) => code >= 0x80)
      .toSorted((left, right) => left - right);

    const faces: { weight: (typeof WEIGHTS)[number]; href: string }[] = [];
    for (const source of sourceFaces) {
      const bytes = await subsetFont(source.bytes, charactersToText(subsetCodes), { targetFormat: 'woff2' });
      const filename = `noto-sans-jp-${source.weight}-fixture.woff2`;
      await writeFile(path.join(fontsDir, filename), bytes);
      faces.push({ weight: source.weight, href: `/fonts/${filename}` });
    }

    const rawCss = fontFaceCss(faces, unicodeRange(subsetCodes));
    const css = options?.cssOverride ? options.cssOverride(rawCss) : rawCss;
    const inlinedHead = inlineJaFontHtml(
      '<link rel="stylesheet" href="/fonts/noto-sans-jp.css" data-ja-font>',
      css,
    );
    const jaHtml = `<!doctype html><html lang="ja"><head>${inlinedHead}${options?.extraLink ?? ''}</head><body><p>${pageText}</p></body></html>`;
    await writeFile(path.join(dir, 'ja', 'index.html'), jaHtml);
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><html lang="en"><body><p>Hello</p></body></html>');
    if (options?.orphanFile) {
      await writeFile(path.join(fontsDir, options.orphanFile), 'orphan');
    }
  }

  it('passes when built Japanese pages carry tight, complete per-page subsets', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ja-font-audit-ok-'));
    try {
      const text = 'こんにちは世界。日本語フォントのテストです。漢字と仮名をしっかり含みます。';
      await buildFixturePage(dir, text, text);
      expect(await auditBuiltJaFonts(dir, sourceFaces)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('serializes concurrent woff2-to-sfnt conversions without corrupting the WASM heap', async () => {
    const [sfnt400, sfnt500] = await Promise.all([
      woff2ToSfnt(sourceFaces[0]!.bytes),
      woff2ToSfnt(sourceFaces[1]!.bytes),
    ]);
    expect(codesInFont(sfnt400).size).toBeGreaterThan(1000);
    expect(codesInFont(sfnt500).size).toBeGreaterThan(1000);
  }, 60_000);

  it('catches missing glyphs from both the subset woff2 and unicode-range', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ja-font-audit-missing-'));
    try {
      const base = 'こんにちは世界。日本語フォントのテストです。漢字と仮名をしっかり含みます。';
      await buildFixturePage(dir, `${base}龍`, base);
      const rules = new Set((await auditBuiltJaFonts(dir, sourceFaces)).map((v) => v.rule));
      expect(rules).toEqual(new Set(['missing-glyphs', 'incomplete-unicode-range']));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('catches site-wide bloat, swap display, ASCII unicode-range, stale links, and orphan files', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ja-font-audit-weedy-'));
    try {
      const pageText = 'こんにちは世界。日本語フォントのテストです。漢字と仮名をしっかり含みます。';
      const bloatedText = `${pageText}龍虎鶴亀鳳凰麒麟`;
      await buildFixturePage(dir, pageText, bloatedText, {
        cssOverride: (css) =>
          css
            .replaceAll('font-display: optional', 'font-display: swap')
            .replaceAll('unicode-range: ', 'unicode-range: U+20-7E, '),
        extraLink: '<link rel="stylesheet" href="/fonts/noto-sans-jp.css" data-ja-font>',
        orphanFile: 'noto-sans-jp.css',
      });
      const rules = new Set((await auditBuiltJaFonts(dir, sourceFaces)).map((v) => v.rule));
      expect(rules).toEqual(
        new Set([
          'unresolved-ja-font-link',
          'invalid-font-display',
          'unused-glyphs',
          'ascii-unicode-range',
          'unused-unicode-range',
          'orphan-font-file',
        ]),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
