export type TerradartCliVersionResult =
  | {
      readonly ok: true;
      readonly pubspecVersion: string;
      readonly readmeVersions: readonly string[];
    }
  | {
      readonly ok: false;
      readonly pubspecVersion: string | null;
      readonly readmeVersions: readonly string[];
      readonly message: string;
    };

const PUBSPEC_TERRADART_CLI_RE = /^[ \t]+terradart_cli:[ \t]+['"]?([^'"#\s]+)['"]?[ \t]*(?:#.*)?$/gm;
const README_TERRADART_CLI_RE =
  /`?terradart_cli`?(?:\s+(?:at|to)\s+|[:@]\s*|\s+)`?v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)`?/g;

export function extractPubspecTerradartCliVersion(pubspec: string): string | null {
  const matches = [...pubspec.matchAll(PUBSPEC_TERRADART_CLI_RE)].map((match) => match[1]).filter(Boolean);
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

export function extractReadmeTerradartCliVersions(readme: string): string[] {
  return [...readme.matchAll(README_TERRADART_CLI_RE)]
    .map((match) => match[1])
    .filter((version): version is string => version !== undefined);
}

export function checkTerradartCliVersion(readme: string, pubspec: string): TerradartCliVersionResult {
  const pubspecVersion = extractPubspecTerradartCliVersion(pubspec);
  const readmeVersions = extractReadmeTerradartCliVersions(readme);

  if (pubspecVersion === null) {
    return {
      ok: false,
      pubspecVersion: null,
      readmeVersions,
      message: 'Could not find a single terradart_cli version in infra/pubspec.yaml',
    };
  }

  if (readmeVersions.length === 0) {
    return {
      ok: false,
      pubspecVersion,
      readmeVersions,
      message: 'Could not find a terradart_cli version in README.md',
    };
  }

  const mismatched = readmeVersions.filter((version) => version !== pubspecVersion);
  if (mismatched.length > 0) {
    return {
      ok: false,
      pubspecVersion,
      readmeVersions,
      message: `README.md documents terradart_cli ${readmeVersions.join(', ')}, but infra/pubspec.yaml pins ${pubspecVersion}`,
    };
  }

  return {
    ok: true,
    pubspecVersion,
    readmeVersions,
  };
}
