import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function withExtensions(base) {
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.mjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (
    specifier === 'next/server' ||
    specifier === 'next/headers' ||
    specifier === 'next/cache' ||
    specifier === 'next/navigation'
  ) {
    const subpath = specifier.slice('next/'.length);
    const target = path.join(repoRoot, 'node_modules', 'next', `${subpath}.js`);
    if (existsSync(target)) {
      return { url: pathToFileURL(target).href, shortCircuit: true };
    }
  }

  if (specifier.startsWith('@/')) {
    const url = withExtensions(path.join(repoRoot, 'src', specifier.slice(2)));
    if (url) return { url, shortCircuit: true };
  }

  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    try {
      return await nextResolve(specifier, context);
    } catch {
      if (context.parentURL) {
        const parentPath = fileURLToPath(new URL(context.parentURL));
        const base = path.resolve(path.dirname(parentPath), specifier);
        const url = withExtensions(base);
        if (url) return { url, shortCircuit: true };
      }
      throw new Error(`Cannot resolve ${specifier} from ${context.parentURL ?? 'unknown'}`);
    }
  }

  return nextResolve(specifier, context);
}
