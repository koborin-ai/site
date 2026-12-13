import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';
import guitarSessionPoster from '../assets/life/broadening-my-shoulders/guitar-session-poster.jpg';
import guitarSessionVideo from '../assets/life/broadening-my-shoulders/guitar-session.mp4';
import SiteVideo from './SiteVideo.astro';

describe('SiteVideo', () => {
  it('renders a native non-autoplay video with aspect ratio from its poster', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SiteVideo, {
      props: {
        src: guitarSessionVideo,
        poster: guitarSessionPoster,
        ariaLabel: 'Acoustic guitar session in a park',
      },
    });

    const expectedPoster = guitarSessionPoster.src.replaceAll('&', '&amp;');

    expect(html).toContain('<video');
    expect(html).toContain('controls');
    expect(html).toContain('playsinline');
    expect(html).toContain('preload="none"');
    expect(html).toContain(`poster="${expectedPoster}"`);
    expect(html).toContain(`width="${guitarSessionPoster.width}"`);
    expect(html).toContain(`height="${guitarSessionPoster.height}"`);
    expect(html).toContain(`aspect-ratio: ${guitarSessionPoster.width} / ${guitarSessionPoster.height}`);
    expect(html).toContain('aria-label="Acoustic guitar session in a park"');
    expect(html).toContain(`<source src="${guitarSessionVideo}" type="video/mp4"`);
    expect(html).not.toContain('autoplay');
    expect(html).not.toContain('fetchpriority');
  });

  it('omits aria-label when not provided', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SiteVideo, {
      props: {
        src: guitarSessionVideo,
        poster: guitarSessionPoster,
      },
    });

    expect(html).not.toContain('aria-label');
  });
});
