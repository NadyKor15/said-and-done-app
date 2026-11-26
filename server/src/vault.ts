// Reads the bot token at run time from the Infisical vault (Universal Auth).
// The machine credential comes from the macOS Keychain; nothing is written to disk,
// nothing secret is printed, and no .env file is used.

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export interface VaultConfig {
  baseUrl: string;
  workspaceId: string;
  environment: string;
  secretPath: string;
  key: string;
}

export const DEFAULT_VAULT: VaultConfig = {
  baseUrl: 'https://vault.example.invalid',
  workspaceId: '00000000-0000-0000-0000-000000000000', // project vault-project
  environment: 'env',
  secretPath: '/vault-path',
  key: 'VAULT_KEY_BOT',
};

export const KEYCHAIN_SERVICE = 'KEYCHAIN_ITEM';

export interface MachineCredential {
  clientId: string;
  clientSecret: string;
}

export type ExecFn = (file: string, args: string[]) => Promise<{ stdout: string }>;

const execFileAsync: ExecFn = promisify(execFile) as unknown as ExecFn;

export async function readKeychainCredential(exec: ExecFn = execFileAsync, service: string = KEYCHAIN_SERVICE): Promise<MachineCredential> {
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

export async function getBotToken(cfg: VaultConfig = DEFAULT_VAULT): Promise<string> {
  const cred = await readKeychainCredential();
  const token = await fetchSecret(cfg, cred);
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error(`vault secret ${cfg.key} does not look like a bot token`);
  return token;
}

/** Key for /lens/* (the glasses app sends it): vault-project /vault-path LENS_KEY. Never logged. */
export const LENS_KEY_NAME = 'LENS_KEY';

export async function getLensKey(cfg: VaultConfig = { ...DEFAULT_VAULT, key: LENS_KEY_NAME }): Promise<string> {
  const cred = await readKeychainCredential();
  const key = await fetchSecret(cfg, cred);
  if (!/^[A-Za-z0-9_-]{32,}$/.test(key)) throw new Error(`vault secret ${cfg.key} is not a long url-safe key`);
  return key;
}

/**
 * Groq key for English speech to text (cloud): project vault-project-stt /vault-path-stt VAULT_KEY_STT,
 * the free tier — the same place `stt-local --groq` reads. Read with a separate read-only
 * identity (Keychain KEYCHAIN_ITEM_STT). Never logged.
 */
export const GROQ_KEYCHAIN_SERVICE = 'KEYCHAIN_ITEM_STT';
export const GROQ_VAULT: VaultConfig = {
  baseUrl: 'https://vault.example.invalid',
  workspaceId: '00000000-0000-0000-0000-000000000001', // project vault-project-stt
  environment: 'env',
  secretPath: '/vault-path-stt',
  key: 'VAULT_KEY_STT',
};

export async function getGroqKey(cfg: VaultConfig = GROQ_VAULT): Promise<string> {
  const cred = await readKeychainCredential(execFileAsync, GROQ_KEYCHAIN_SERVICE);
  const key = await fetchSecret(cfg, cred);
  if (!/^[A-Za-z0-9_-]{20,}$/.test(key)) throw new Error(`vault secret ${cfg.key} does not look like an API key`);
  return key;
}
