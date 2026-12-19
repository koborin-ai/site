import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  checkTerradartCliVersion,
  extractPubspecTerradartCliVersion,
  extractReadmeTerradartCliVersions,
} from './terradart-cli-version.ts';

const readmePath = new URL('../../README.md', import.meta.url);
const pubspecPath = new URL('../../infra/pubspec.yaml', import.meta.url);

const samplePubspec = [
  'name: koborin_ai_infra',
  'dev_dependencies:',
  '  lints: ^6.0.0',
  '  terradart_cli: 0.38.1',
  '  test: ^1.31.2',
  '',
].join('\n');

describe('README terradart_cli version guard', () => {
  it('matches the terradart_cli version pinned in infra/pubspec.yaml', async () => {
    const [readme, pubspec] = await Promise.all([readFile(readmePath, 'utf8'), readFile(pubspecPath, 'utf8')]);
    const result = checkTerradartCliVersion(readme, pubspec);

    expect(result.ok, result.ok ? undefined : result.message).toBe(true);
    if (result.ok) {
      expect(result.readmeVersions).toEqual([result.pubspecVersion]);
    }
  });
});

describe('checkTerradartCliVersion', () => {
  it('passes when README.md and infra/pubspec.yaml specify the same version', () => {
    const readme = '`infra/pubspec.yaml` sets `terradart.engine` to `tofu` and pins `terradart_cli` at `0.38.1`.';

    expect(checkTerradartCliVersion(readme, samplePubspec)).toEqual({
      ok: true,
      pubspecVersion: '0.38.1',
      readmeVersions: ['0.38.1'],
    });
  });

  it('catches the stale README pin (0.35.0 vs 0.38.1)', () => {
    const staleReadme = '`infra/pubspec.yaml` sets `terradart.engine` to `tofu` and pins `terradart_cli` at `0.35.0`.';
    const result = checkTerradartCliVersion(staleReadme, samplePubspec);

    expect(result).toEqual({
      ok: false,
      pubspecVersion: '0.38.1',
      readmeVersions: ['0.35.0'],
      message: 'README.md documents terradart_cli 0.35.0, but infra/pubspec.yaml pins 0.38.1',
    });
  });

  it('fails when any repeated README mention drifts from pubspec.yaml', () => {
    const readme = [
      'Pins `terradart_cli` at `0.38.1`.',
      'Older note still mentions `terradart_cli` at `0.35.0`.',
    ].join('\n');
    const result = checkTerradartCliVersion(readme, samplePubspec);

    expect(result.ok).toBe(false);
    expect(result.readmeVersions).toEqual(['0.38.1', '0.35.0']);
  });

  it('fails when README.md omits the terradart_cli version', () => {
    const readme = 'Run `dart run terradart_cli:terradart plan` for the `site` stack.';
    const result = checkTerradartCliVersion(readme, samplePubspec);

    expect(result.ok).toBe(false);
    expect(result.readmeVersions).toEqual([]);
  });

  it('fails when infra/pubspec.yaml has no single terradart_cli entry', () => {
    const missing = 'dev_dependencies:\n  test: ^1.31.2\n';
    const duplicate = 'dev_dependencies:\n  terradart_cli: 0.38.1\n  terradart_cli: 0.35.0\n';

    expect(extractPubspecTerradartCliVersion(missing)).toBeNull();
    expect(extractPubspecTerradartCliVersion(duplicate)).toBeNull();
    expect(checkTerradartCliVersion('pins `terradart_cli` at `0.38.1`', missing).ok).toBe(false);
  });

  it('ignores commented lines in pubspec.yaml and command invocations in README.md', () => {
    const pubspecWithComment = [
      'dev_dependencies:',
      '  # terradart_cli: 0.35.0',
      '  terradart_cli: "0.38.1" # pinned',
    ].join('\n');
    const readmeWithCommand = [
      'Pins `terradart_cli` at `0.38.1`.',
      'Runs `dart run terradart_cli:terradart plan`.',
    ].join('\n');

    expect(extractPubspecTerradartCliVersion(pubspecWithComment)).toBe('0.38.1');
    expect(extractReadmeTerradartCliVersions(readmeWithCommand)).toEqual(['0.38.1']);
    expect(checkTerradartCliVersion(readmeWithCommand, pubspecWithComment).ok).toBe(true);
  });
});
