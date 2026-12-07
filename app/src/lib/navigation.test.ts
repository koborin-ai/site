import { describe, expect, it } from 'vitest';
import { alternateHref, hreflangLinks } from './navigation';

describe('language switch', () => {
  it('links the translated page when it exists', () => {
    const available = new Set(['tech/stars-digest', 'ja/tech/stars-digest', 'index', 'ja/index']);
    expect(alternateHref('tech/stars-digest', available)).toEqual([
      { locale: 'en', href: '/blog/stars-digest/' },
      { locale: 'ja', href: '/ja/blog/stars-digest/' },
    ]);
  });

  it('falls back to the other home when the pair is missing', () => {
    const available = new Set(['tech/stars-digest', 'index', 'ja']);
    expect(alternateHref('tech/stars-digest', available)).toEqual([
      { locale: 'en', href: '/blog/stars-digest/' },
      { locale: 'ja', href: '/ja/' },
    ]);
  });

  it('pairs the Japanese home id ja with the English home', () => {
    const available = new Set(['index', 'ja']);
    expect(hreflangLinks('ja', available, 'https://koborin.ai')).toEqual([
      { hreflang: 'en', href: 'https://koborin.ai/' },
      { hreflang: 'ja', href: 'https://koborin.ai/ja/' },
      { hreflang: 'x-default', href: 'https://koborin.ai/' },
    ]);
  });
});
