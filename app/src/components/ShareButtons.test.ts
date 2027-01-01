import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';
import ShareButtons from './ShareButtons.astro';

async function renderShareButtons(pathname: string, url: string, title: string): Promise<string> {
  const container = await AstroContainer.create();
  return container.renderToString(ShareButtons, {
    props: { url, title },
    request: new Request(`https://koborin.ai${pathname}`),
  });
}

describe('ShareButtons', () => {
  it.each([
    {
      locale: 'en',
      pathname: '/blog/reflections-on-2026/',
      shareLabel: 'Share',
      copyLabel: 'Copy link',
      copiedText: 'Copied!',
    },
    {
      locale: 'ja',
      pathname: '/ja/blog/reflections-on-2026/',
      shareLabel: 'シェア',
      copyLabel: 'リンクをコピー',
      copiedText: 'コピーしました！',
    },
  ])('renders only X, LinkedIn, and Copy link in order for $locale', async ({ pathname, shareLabel, copyLabel, copiedText }) => {
    const articleUrl = `https://koborin.ai${pathname}`;
    const title = 'Reflections on 2026';
    const html = await renderShareButtons(pathname, articleUrl, title);

    expect(html).toContain(`<span class="share-label"`);
    expect(html).toContain(`>${shareLabel}</span>`);

    const labels = [...html.matchAll(/\baria-label="([^"]+)"/g)].map((match) => match[1]);
    expect(labels).toEqual(['Share on X', 'Share on LinkedIn', copyLabel]);

    const encodedUrl = encodeURIComponent(articleUrl);
    const encodedTitle = encodeURIComponent(title);
    expect(html).toContain(`href="https://x.com/intent/tweet?url=${encodedUrl}&amp;text=${encodedTitle}"`);
    expect(html).toContain(`href="https://www.linkedin.com/sharing/share-offsite/?url=${encodedUrl}"`);
    expect(html).toContain(`data-url="${articleUrl}"`);
    expect(html).toContain(`data-copied-text="${copiedText}"`);

    expect(html).not.toContain('facebook.com');
    expect(html).not.toContain('bsky.app');
    expect(html).not.toContain('mastodonshare.com');
    expect(html).not.toContain('b.hatena.ne.jp');
  });
});
