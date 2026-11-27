// Secrets at run time: the bot token, the lens key and the Groq key.
//
// Simplest path (no vault): put the value itself in the environment —
//   SAID_DONE_BOT_TOKEN, SAID_DONE_LENS_KEY, SAID_DONE_GROQ_KEY.
//
// Vault path (Infisical, Universal Auth): when the direct variable is not set, the value is read from
// an Infisical vault with a machine credential ({clientId, clientSecret} JSON) kept in the macOS
// Keychain. Where to look is configured only through the environment (see .env.example), never in code:
//   VAULT_URL, VAULT_PROJECT_ID, VAULT_ENV,
//   VAULT_BOT_TOKEN_PATH / VAULT_BOT_TOKEN_NAME, VAULT_LENS_KEY_PATH / VAULT_LENS_KEY_NAME, KEYCHAIN_BOT_ITEM,
//   VAULT_STT_PROJECT_ID / VAULT_STT_PATH / VAULT_STT_NAME, KEYCHAIN_STT_ITEM (VAULT_STT_ENV, default VAULT_ENV).
//
// A git-ignored `.env.local` in the repo root is read once if present; variables already set in the
// environment win. Nothing secret is written to disk or printed.

import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv, promisify } from 'node:util';

export interface VaultConfig {
  baseUrl: string;
  workspaceId: string;
  environment: string;
  secretPath: string;
  key: string;
}

export type Env = Record<string, string | undefined>;

const LOCAL_ENV_FILE = fileURLToPath(new URL('../../.env.local', import.meta.url));
let localEnvLoaded = false;

/** Reads `.env.local` (repo root) into process.env once, without overriding what is already set. */
export function loadLocalEnv(file: string = LOCAL_ENV_FILE, target: Env = process.env): number {
  if (!existsSync(file)) return 0;
  const parsed = parseEnv(readFileSync(file, 'utf8')) as Record<string, string>;
  let n = 0;
  for (const [k, v] of Object.entries(parsed)) {
    if (target[k] === undefined) {
      target[k] = v;
      n += 1;
    }
  }
  return n;
}

function runtimeEnv(): Env {
  if (!localEnvLoaded) {
    localEnvLoaded = true;
    loadLocalEnv();
  }
  return process.env;
}

function need(env: Env, names: string[], what: string, direct: string): Record<string, string> {
  const missing = names.filter((n) => !env[n]?.trim());
  if (missing.length) {
    throw new Error(`${what}: set ${direct}, or the vault settings (missing: ${missing.join(', ')}; see .env.example)`);
  }
  return Object.fromEntries(names.map((n) => [n, env[n]!.trim()]));
}

export interface VaultTarget {
  cfg: VaultConfig;
  keychainItem: string;
}

export function botTokenTarget(env: Env): VaultTarget {
  const v = need(env, ['VAULT_URL', 'VAULT_PROJECT_ID', 'VAULT_ENV', 'VAULT_BOT_TOKEN_PATH', 'VAULT_BOT_TOKEN_NAME', 'KEYCHAIN_BOT_ITEM'], 'bot token', 'SAID_DONE_BOT_TOKEN');
  return {
    cfg: { baseUrl: v.VAULT_URL, workspaceId: v.VAULT_PROJECT_ID, environment: v.VAULT_ENV, secretPath: v.VAULT_BOT_TOKEN_PATH, key: v.VAULT_BOT_TOKEN_NAME },
    keychainItem: v.KEYCHAIN_BOT_ITEM,
  };
}

export function lensKeyTarget(env: Env): VaultTarget {
  const v = need(env, ['VAULT_URL', 'VAULT_PROJECT_ID', 'VAULT_ENV', 'VAULT_LENS_KEY_PATH', 'VAULT_LENS_KEY_NAME', 'KEYCHAIN_BOT_ITEM'], 'lens key', 'SAID_DONE_LENS_KEY');
  return {
    cfg: { baseUrl: v.VAULT_URL, workspaceId: v.VAULT_PROJECT_ID, environment: v.VAULT_ENV, secretPath: v.VAULT_LENS_KEY_PATH, key: v.VAULT_LENS_KEY_NAME },
    keychainItem: v.KEYCHAIN_BOT_ITEM,
  };
}

export function groqKeyTarget(env: Env): VaultTarget {
  const withEnv: Env = { ...env, VAULT_STT_ENV: env.VAULT_STT_ENV?.trim() || env.VAULT_ENV };
  const v = need(withEnv, ['VAULT_URL', 'VAULT_STT_PROJECT_ID', 'VAULT_STT_ENV', 'VAULT_STT_PATH', 'VAULT_STT_NAME', 'KEYCHAIN_STT_ITEM'], 'Groq key', 'SAID_DONE_GROQ_KEY');
  return {
    cfg: { baseUrl: v.VAULT_URL, workspaceId: v.VAULT_STT_PROJECT_ID, environment: v.VAULT_STT_ENV, secretPath: v.VAULT_STT_PATH, key: v.VAULT_STT_NAME },
    keychainItem: v.KEYCHAIN_STT_ITEM,
  };
}

export interface MachineCredential {
  clientId: string;
  clientSecret: string;
}

export type ExecFn = (file: string, args: string[]) => Promise<{ stdout: string }>;

const execFileAsync: ExecFn = promisify(execFile) as unknown as ExecFn;

export async function readKeychainCredential(exec: ExecFn, service: string): Promise<MachineCredential> {
  let stdout: string;
  try {
    ({ stdout } = await exec('security', ['find-generic-password', '-s', service, '-w']));
  } catch {
    throw new Error(`Keychain item "${service}" not readable (security find-generic-password failed)`);
  }
  let parsed: Partial<MachineCredential>;
  try {
    parsed = JSON.parse(stdout.trim()) as Partial<MachineCredential>;
  } catch {
    throw new Error(`Keychain item "${service}" is not JSON`);
  }
  if (!parsed.clientId || !parsed.clientSecret) {
    throw new Error(`Keychain item "${service}" has no clientId/clientSecret`);
  }
  return { clientId: parsed.clientId, clientSecret: parsed.clientSecret };
}

export async function fetchSecret(cfg: VaultConfig, cred: MachineCredential, fetchImpl: typeof fetch = fetch): Promise<string> {
  const loginRes = await fetchImpl(`${cfg.baseUrl}/api/v1/auth/universal-auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: cred.clientId, clientSecret: cred.clientSecret }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!loginRes.ok) throw new Error(`vault login failed: HTTP ${loginRes.status}`);
  const login = (await loginRes.json()) as { accessToken?: string };
  if (!login.accessToken) throw new Error('vault login returned no access token');

  const q = new URLSearchParams({ workspaceId: cfg.workspaceId, environment: cfg.environment, secretPath: cfg.secretPath });
  const secretRes = await fetchImpl(`${cfg.baseUrl}/api/v3/secrets/raw/${encodeURIComponent(cfg.key)}?${q}`, {
    headers: { authorization: `Bearer ${login.accessToken}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!secretRes.ok) throw new Error(`vault read of ${cfg.secretPath}/${cfg.key} failed: HTTP ${secretRes.status}`);
  const body = (await secretRes.json()) as { secret?: { secretValue?: string } };
  const value = body.secret?.secretValue?.trim();
  if (!value) throw new Error(`vault secret ${cfg.secretPath}/${cfg.key} is empty`);
  return value;
}

export interface SecretDeps {
  env?: Env;
  exec?: ExecFn;
  fetchImpl?: typeof fetch;
}

async function readSecret(
  direct: string,
  target: (env: Env) => VaultTarget,
  check: RegExp,
  label: string,
  deps: SecretDeps,
): Promise<string> {
  const env = deps.env ?? runtimeEnv();
  const fromEnv = env[direct]?.trim();
  if (fromEnv) {
    if (!check.test(fromEnv)) throw new Error(`${direct} does not look like ${label}`);
    return fromEnv;
  }
  const t = target(env);
  const cred = await readKeychainCredential(deps.exec ?? execFileAsync, t.keychainItem);
  const value = await fetchSecret(t.cfg, cred, deps.fetchImpl);
  if (!check.test(value)) throw new Error(`vault secret ${t.cfg.key} does not look like ${label}`);
  return value;
}

/** Telegram bot token: SAID_DONE_BOT_TOKEN, or the vault. Never logged. */
export function getBotToken(deps: SecretDeps = {}): Promise<string> {
  return readSecret('SAID_DONE_BOT_TOKEN', botTokenTarget, /^\d+:[A-Za-z0-9_-]{20,}$/, 'a bot token', deps);
}

/** Key for /lens/* (the glasses app sends it): SAID_DONE_LENS_KEY, or the vault. Never logged. */
export function getLensKey(deps: SecretDeps = {}): Promise<string> {
  return readSecret('SAID_DONE_LENS_KEY', lensKeyTarget, /^[A-Za-z0-9_-]{32,}$/, 'a long url-safe key', deps);
}

/** Groq key for English speech to text (cloud): SAID_DONE_GROQ_KEY, or the vault. Never logged. */
export function getGroqKey(deps: SecretDeps = {}): Promise<string> {
  return readSecret('SAID_DONE_GROQ_KEY', groqKeyTarget, /^[A-Za-z0-9_-]{20,}$/, 'an API key', deps);
}
