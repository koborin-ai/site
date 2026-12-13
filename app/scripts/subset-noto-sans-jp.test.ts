import { describe, expect, it } from 'vitest';
import {
  collectCharacters,
  collectPageCharacters,
  decodeEntities,
  fontFaceCss,
  inlineJaFontHtml,
  unicodeRange,
  verticalOverrides,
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

  it('reads a numeric character reference as the character it names', () => {
    expect(decodeEntities('&#x6F22;')).toBe('漢');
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

  it('turns the source face metrics into the fallback overrides', () => {
    expect(verticalOverrides({ unitsPerEm: 1000, ascent: 1160, descent: -288, lineGap: 0 })).toEqual({
      ascent: '116%',
      descent: '28.8%',
      lineGap: '0%',
    });
  });
});
