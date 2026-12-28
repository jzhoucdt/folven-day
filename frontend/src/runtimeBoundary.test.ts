import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(process.cwd(), 'src');

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walkTsFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) results.push(full);
  }
  return results;
}

function extractImports(filePath: string): string[] {
  const content = fs.readFileSync(filePath, 'utf8');
  return [...content.matchAll(/^\s*(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm)]
    .map((m) => m[1]!);
}

function resolveRelativeImport(fromFile: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) ?? null;
}

function collectTransitiveDependencies(entryFile: string): Set<string> {
  const visited = new Set<string>();
  const stack = [entryFile];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const specifier of extractImports(current)) {
      if (!specifier.startsWith('.')) {
        visited.add(`pkg:${specifier}`);
        continue;
      }
      const resolved = resolveRelativeImport(current, specifier);
      if (!resolved) continue;
      const rel = path.relative(srcDir, resolved).replace(/\\/g, '/');
      if (!visited.has(rel)) {
        visited.add(rel);
        stack.push(resolved);
      }
    }
  }
  return visited;
}

describe('runtime and type boundary invariants', () => {
  it('removes the UTF-8 BOM from runtime.ts and leaves zero production importers of runtime.ts', () => {
    const runtimeFile = path.join(srcDir, 'runtime.ts');
    const raw = fs.readFileSync(runtimeFile, 'utf8');
    expect(raw.includes('\uFEFF')).toBe(false);

    const productionFiles = walkTsFiles(srcDir).filter(
      (file) => !/\.test\.(ts|tsx)$/.test(file) && file !== runtimeFile,
    );
    const runtimeImporters: string[] = [];
    for (const file of productionFiles) {
      for (const specifier of extractImports(file)) {
        const resolved = resolveRelativeImport(file, specifier);
        if (resolved === runtimeFile) {
          runtimeImporters.push(path.relative(srcDir, file).replace(/\\/g, '/'));
        }
      }
    }
    expect(runtimeImporters).toEqual([]);
  });

  it('prevents pure HTTP auth and admin modules from transitively importing Dexie, syncEngine, or native workspace orchestration', () => {
    const pureHttpModules = [
      'features/auth/authSession.ts',
      'features/auth/useAliyunCaptcha.ts',
      'features/auth/Turnstile.tsx',
      'features/auth/OidcCallbackFeedback.tsx',
      'features/settings/common.ts',
      'lib/describeError.ts',
      ...walkTsFiles(path.join(srcDir, 'features/settings/admin'))
        .filter((file) => !/\.test\.(ts|tsx)$/.test(file))
        .map((file) => path.relative(srcDir, file).replace(/\\/g, '/')),
    ];

    for (const relPath of pureHttpModules) {
      const fullPath = path.join(srcDir, relPath);
      const directNative = extractImports(fullPath).filter((spec) => spec.includes('native/'));
      expect(directNative, `${relPath} directly imports native bridge ${directNative.join(', ')}`).toEqual([]);
    }

    const authAndAdminModules = [
      ...walkTsFiles(path.join(srcDir, 'features/auth'))
        .filter((file) => !/\.test\.(ts|tsx)$/.test(file))
        .map((file) => path.relative(srcDir, file).replace(/\\/g, '/')),
      ...pureHttpModules,
    ];

    for (const relPath of new Set(authAndAdminModules)) {
      const fullPath = path.join(srcDir, relPath);
      const deps = collectTransitiveDependencies(fullPath);
      const forbidden = [...deps].filter(
        (dep) =>
          dep === 'pkg:dexie' ||
          dep.startsWith('storage/') ||
          dep === 'native/nativeWorkspace.ts' ||
          dep === 'native/taskReminders.ts',
      );
      expect(forbidden, `${relPath} unexpectedly imports ${forbidden.join(', ')}`).toEqual([]);
    }

    // describeError must stay completely independent of native bridges as well.
    const describeDeps = collectTransitiveDependencies(path.join(srcDir, 'lib/describeError.ts'));
    expect([...describeDeps].filter((dep) => dep.startsWith('native/'))).toEqual([]);
  });

  it('exports zero colliding type or interface names between types.ts and types/domain.ts', () => {
    const viewTypesSrc = fs.readFileSync(path.join(srcDir, 'types.ts'), 'utf8');
    const domainTypesSrc = fs.readFileSync(path.join(srcDir, 'types/domain.ts'), 'utf8');

    const extractExportedTypeNames = (src: string) =>
      new Set([...src.matchAll(/^export\s+(?:interface|type)\s+(\w+)/gm)].map((m) => m[1]!));

    const viewNames = extractExportedTypeNames(viewTypesSrc);
    const domainNames = extractExportedTypeNames(domainTypesSrc);
    const collisions = [...viewNames].filter((name) => domainNames.has(name));

    expect(collisions).toEqual([]);
  });
});
