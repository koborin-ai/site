import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { describe, expect, it } from 'vitest';
import contractEmail from '../assets/life/broadening-my-shoulders/chocozap-contract-complete-2026-08-11.png';
import SiteImage from './SiteImage.astro';

const alt = 'chocoZAP plan signup confirmation email';

describe('SiteImage', () => {
  it('renders inline-compact inside a compact picture sized for 560px', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SiteImage, {
      props: { src: contractEmail, alt, variant: 'inline-compact' },
    });

    expect(html).toContain('<picture class="image-compact">');
    expect(html).toContain('sizes="(max-width: 600px) 100vw, 560px"');
    expect(html).toContain(`alt="${alt}"`);
  });

  it('keeps inline pictures unclassed and sized for 800px', async () => {
    const container = await AstroContainer.create();
    const html = await container.renderToString(SiteImage, {
      props: { src: contractEmail, alt, variant: 'inline' },
    });

    expect(html).toContain('<picture>');
    expect(html).not.toContain('image-compact');
    expect(html).toContain('sizes="(max-width: 768px) 100vw, 800px"');
    expect(html).toContain(`alt="${alt}"`);
  });

  it('loads eagerly with high fetchpriority when priority is set, and defaults to lazy', async () => {
    const container = await AstroContainer.create();
    const defaultHtml = await container.renderToString(SiteImage, {
      props: { src: contractEmail, alt, variant: 'card' },
    });
    const priorityHtml = await container.renderToString(SiteImage, {
      props: { src: contractEmail, alt, variant: 'card', priority: true },
    });

    expect(defaultHtml).toContain('loading="lazy"');
    expect(defaultHtml).toContain('fetchpriority="auto"');
    expect(defaultHtml).toContain('sizes="(max-width: 600px) 100vw, 120px"');
    expect(priorityHtml).toContain('loading="eager"');
    expect(priorityHtml).toContain('fetchpriority="high"');
    expect(priorityHtml).toContain('decoding="async"');
  });
});
