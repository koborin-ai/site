# koborin.ai

<!-- markdownlint-disable MD033 -->

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/mark-lockup-dark.svg">
  <img alt="koborin.ai" src="./assets/mark-lockup-light.svg" width="233" height="40">
</picture>

<!-- markdownlint-enable MD033 -->

Software engineer. Building tools, thinking about life.

Astro site served by Cloudflare Worker `koborin-ai-web` at `koborin.ai`. Infrastructure uses TerraDart (`terradart_cli` at `0.40.0` in `infra/pubspec.yaml`).

## Set up locally

```bash
mise install
npm ci --prefix app
npm exec --prefix app -- playwright install chromium
mise run check
npm run build --prefix app
```
