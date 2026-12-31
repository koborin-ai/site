import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it, vi } from 'vitest';
import avatarFenderKn from '../assets/life/reflections-on-2026/avatar-fender-kn.jpg';
import avatarFlutterDev from '../assets/life/reflections-on-2026/avatar-flutterdev.jpg';
import avatarTerradartDev from '../assets/life/reflections-on-2026/avatar-terradart-dev.jpg';
import terradartBetaGraphic from '../assets/life/reflections-on-2026/terradart-v040-beta.png';
import XPostCard from './XPostCard.astro';

describe('XPostCard', () => {
  it('renders a static tweet card with quoted post without fetching external resources', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const container = await AstroContainer.create();
      const html = await container.renderToString(XPostCard, {
        props: {
          href: 'https://x.com/FlutterDev/status/2095926190355759224',
          authorName: 'Flutter',
          authorHandle: '@FlutterDev',
          avatar: avatarFlutterDev,
          date: 'Sep 4, 2026',
          text: 'Full-stack Dart is becoming a reality! 😍',
          quoted: {
            authorName: 'Nozomi Koborinai',
            authorHandle: 'fender_kn',
            avatar: avatarFenderKn,
            text: 'TerraDart is now alpha: type-safe IaC for Dart.',
          },
        },
        request: new Request('https://koborin.ai/blog/reflections-on-2026/'),
      });

      expect(fetchSpy).not.toHaveBeenCalled();
      expect(html).not.toContain('<script');
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain('>Flutter<');
      expect(html).toContain('>@FlutterDev<');
      expect(html).toContain('Full-stack Dart is becoming a reality! 😍');
      expect(html).toContain('x-post-quote');
      expect(html).toContain('>Nozomi Koborinai<');
      expect(html).toContain('>@fender_kn<');
      expect(html).toContain('TerraDart is now alpha: type-safe IaC for Dart.');
      expect(html).toContain('Sep 4, 2026');
      expect(html).toContain('View on X');
      expect(html).toContain('class="no-zoom"');
      expect(html).not.toContain('x-post-media');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('renders attached media with no-zoom and Japanese footer labels on /ja/ routes', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(XPostCard, {
      props: {
        href: 'https://x.com/terradart_dev/status/2136819244155461701',
        authorName: 'Terradart',
        authorHandle: 'terradart_dev',
        avatar: avatarTerradartDev,
        date: '2026 年 12 月 26 日',
        text: 'Terradart 0.40.0 is out, our first beta! 🚀\n\n- 6 providers',
        media: terradartBetaGraphic,
        mediaAlt: 'Terradart 0.40.0 ベータ版リリースの告知画像',
      },
      request: new Request('https://koborin.ai/ja/blog/reflections-on-2026/'),
    });

    expect(html).toContain('x-post-media');
    expect(html).toContain('alt="Terradart 0.40.0 ベータ版リリースの告知画像"');
    expect(html).toContain('class="no-zoom"');
    expect(html).toContain('2026 年 12 月 26 日');
    expect(html).toContain('X で見る');
    expect(html).not.toContain('x-post-quote');
  });

  it('throws when required props or mediaAlt are missing', async () => {
    const container = await AstroContainer.create();

    await expect(
      container.renderToString(XPostCard, {
        props: {
          href: 'https://x.com/terradart_dev/status/2136819244155461701',
          authorName: 'Terradart',
          authorHandle: 'terradart_dev',
          avatar: avatarTerradartDev,
          date: 'Dec 26, 2026',
          text: '   ',
        },
      }),
    ).rejects.toThrow(/requires non-empty/);

    await expect(
      container.renderToString(XPostCard, {
        props: {
          href: 'https://x.com/terradart_dev/status/2136819244155461701',
          authorName: 'Terradart',
          authorHandle: 'terradart_dev',
          avatar: avatarTerradartDev,
          date: 'Dec 26, 2026',
          text: 'Beta out!',
          media: terradartBetaGraphic,
        },
      }),
    ).rejects.toThrow(/requires a non-empty mediaAlt/);
  });
});
