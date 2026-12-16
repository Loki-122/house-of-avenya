import { existsSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const PRODUCTION_SUPABASE_HOST = 'fyfbxtzjvjzmbzprubiy.supabase.co';
const ALLOWED_KEYS = new Set([
  'NEXT_PUBLIC_SUPABASE_STAGING_URL',
  'NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY',
  'SUPABASE_STAGING_SERVICE_ROLE_KEY',
]);

const envPath = '.env.staging.local';
if (!existsSync(envPath)) {
  console.error(
    `Missing ${envPath}. Copy .env.staging.example to ${envPath} and fill in the STAGING project values from the Supabase dashboard (Project Settings → API).`,
  );
  process.exit(1);
}

const stagingEnv = {};
for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!match || match[1].startsWith('#')) continue;
  const [, key, rawValue] = match;
  if (!ALLOWED_KEYS.has(key)) continue;
  const value = rawValue.trim().replace(/^"(.*)"$/, '$1');
  if (value) stagingEnv[key] = value;
}

const stagingUrl = stagingEnv.NEXT_PUBLIC_SUPABASE_STAGING_URL;
if (!stagingUrl) {
  console.error(`No NEXT_PUBLIC_SUPABASE_STAGING_URL in ${envPath}. Aborting.`);
  process.exit(1);
}

let host = null;
try {
  host = new URL(stagingUrl).hostname;
} catch {
  console.error(`NEXT_PUBLIC_SUPABASE_STAGING_URL in ${envPath} is not a valid URL. Aborting.`);
  process.exit(1);
}

if (host === PRODUCTION_SUPABASE_HOST) {
  console.error(
    'NEXT_PUBLIC_SUPABASE_STAGING_URL points at the PRODUCTION project. Refusing to start staging against production.',
  );
  process.exit(1);
}

if (!stagingEnv.NEXT_PUBLIC_SUPABASE_STAGING_ANON_KEY || !stagingEnv.SUPABASE_STAGING_SERVICE_ROLE_KEY) {
  console.error(
    'Staging anon key and/or service-role key missing in .env.staging.local. Aborting (no fallback to production keys).',
  );
  process.exit(1);
}

console.log(`Starting Next.js dev server against STAGING Supabase host: ${host}`);

const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(command, ['next', 'dev', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, ...stagingEnv },
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
