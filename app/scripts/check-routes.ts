import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listRoutes } from './list-routes.ts';

export type RouteDiff = {
  missing: string[];
  generated: string[];
  unexpected: string[];
  duplicates: string[];
};

export function diffRoutes(baseline: readonly string[], actual: readonly string[]): RouteDiff {
  const actualSet = new Set(actual);
  const baselineSet = new Set<string>();
  const duplicates: string[] = [];

  for (const url of baseline) {
    if (baselineSet.has(url)) duplicates.push(url);
    else baselineSet.add(url);
  }

  const missing = [...baselineSet].filter((url) => !actualSet.has(url));
  const generated = actual.filter((url) => !baselineSet.has(url) && url.startsWith('/og/') && url.endsWith('.webp'));
  const generatedSet = new Set(generated);
  const unexpected = actual.filter((url) => !baselineSet.has(url) && !generatedSet.has(url));
  return { missing, generated, unexpected, duplicates };
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultBaselinePath = path.join(scriptDir, 'routes-baseline.txt');
const defaultDistDir = path.join(scriptDir, '..', 'dist');

export async function readBaseline(baselinePath: string = defaultBaselinePath): Promise<string[]> {
  return (await readFile(baselinePath, 'utf8'))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

if (import.meta.main) {
  const distDir = process.argv[2] ?? defaultDistDir;
  const baselinePath = process.argv[3] ?? defaultBaselinePath;
  const baseline = await readBaseline(baselinePath);
  const actual = await listRoutes(distDir);
  const result = diffRoutes(baseline, actual);

  process.stdout.write(
    [
      `baseline ${baseline.length}`,
      `actual ${actual.length}`,
      `generated og webp ${result.generated.length}`,
      `missing ${result.missing.length}`,
      `added ${result.unexpected.length}`,
      `duplicates ${result.duplicates.length}`,
    ].join('\n') + '\n',
  );

  if (result.missing.length > 0) {
    process.stderr.write(`missing or stale baseline urls (update app/scripts/routes-baseline.txt):\n${result.missing.join('\n')}\n`);
  }
  if (result.unexpected.length > 0) {
    process.stderr.write(`added urls (add to app/scripts/routes-baseline.txt):\n${result.unexpected.join('\n')}\n`);
  }
  if (result.duplicates.length > 0) {
    process.stderr.write(`duplicate baseline urls:\n${result.duplicates.join('\n')}\n`);
  }

  if (result.missing.length > 0 || result.unexpected.length > 0 || result.duplicates.length > 0) {
    process.exit(1);
  }
}
