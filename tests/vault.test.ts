import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  botTokenTarget,
  fetchSecret,
  getBotToken,
  getGroqKey,
  getLensKey,
  groqKeyTarget,
  lensKeyTarget,
  loadLocalEnv,
  readKeychainCredential,
  type Env,
  type VaultConfig,
} from '../server/src/vault.ts';

// Synthetic values only: no real vault, project, path or Keychain item names.
const ENV: Env = {
  VAULT_URL: 'https://vault.example.test',
  VAULT_PROJECT_ID: '00000000-0000-4000-8000-000000000001',
  VAULT_ENV: 'test-env',
  VAULT_BOT_TOKEN_PATH: '/example-app',
  VAULT_BOT_TOKEN_NAME: 'EXAMPLE_BOT_TOKEN',
  VAULT_LENS_KEY_PATH: '/example-app',
  VAULT_LENS_KEY_NAME: 'EXAMPLE_LENS_KEY',
  KEYCHAIN_BOT_ITEM: 'example-keychain-item',
  VAULT_STT_PROJECT_ID: '00000000-0000-4000-8000-000000000002',
  VAULT_STT_PATH: '/example-stt',
  VAULT_STT_NAME: 'EXAMPLE_STT_KEY',
  KEYCHAIN_STT_ITEM: 'example-keychain-stt-item',
};

const CRED = { clientId: 'client-id-test', clientSecret: 'client-secret-test-value' };
let server: Server | null = null;
afterEach(async () => {
  await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
  server = null;
});

async function fakeVault(opts: { loginStatus?: number; secretStatus?: number; value?: string } = {}) {
  const seen: { login?: any; secretUrl?: string; auth?: string } = {};
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url === '/api/v1/auth/universal-auth/login' && req.method === 'POST') {
        seen.login = JSON.parse(body);
        res.writeHead(opts.loginStatus ?? 200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ accessToken: 'vault-access-token', expiresIn: 7200, tokenType: 'Bearer' }));
        return;
      }
      seen.secretUrl = req.url;
      seen.auth = req.headers.authorization;
      res.writeHead(opts.secretStatus ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ secret: { secretKey: 'EXAMPLE_BOT_TOKEN', secretValue: opts.value ?? '42:secret-bot-token-value-xyz\n' } }));
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  const cfg: VaultConfig = { ...botTokenTarget(ENV).cfg, baseUrl };
  return { cfg, baseUrl, seen };
}

const keychain = (expectItem: string) => async (file: string, args: string[]) => {
  expect(file).toBe('security');
  expect(args).toEqual(['find-generic-password', '-s', expectItem, '-w']);
  return { stdout: JSON.stringify({ identityId: 'x', ...CRED }) + '\n' };
};

describe('vault: Keychain credential', () => {
  it('parses clientId/clientSecret from the Keychain item', async () => {
    expect(await readKeychainCredential(keychain('example-keychain-item'), 'example-keychain-item')).toEqual(CRED);
  });

  it('fails clearly without echoing the item content', async () => {
    const bad = async () => ({ stdout: 'not-json client-secret-test-value' });
    await expect(readKeychainCredential(bad, 'item')).rejects.toThrow(/is not JSON$/);
    const missing = async () => ({ stdout: JSON.stringify({ clientId: 'a' }) });
    await expect(readKeychainCredential(missing, 'item')).rejects.toThrow(/no clientId\/clientSecret/);
    const err = await readKeychainCredential(bad, 'item').catch((e: Error) => e.message);
    expect(err).not.toContain('client-secret-test-value');
  });
});

describe('vault: secret read', () => {
  it('logs in with Universal Auth, then reads the secret with the bearer token', async () => {
    const { cfg, seen } = await fakeVault();
    const value = await fetchSecret(cfg, CRED);
    expect(value).toBe('42:secret-bot-token-value-xyz');
    expect(seen.login).toEqual(CRED);
    expect(seen.auth).toBe('Bearer vault-access-token');
    const url = new URL(seen.secretUrl!, 'http://x');
    expect(url.pathname).toBe('/api/v3/secrets/raw/EXAMPLE_BOT_TOKEN');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      workspaceId: '00000000-0000-4000-8000-000000000001',
      environment: 'test-env',
      secretPath: '/example-app',
    });
  });

  it('errors carry the HTTP status, never the secret or credential', async () => {
    const a = await fakeVault({ loginStatus: 401 });
    const e1 = await fetchSecret(a.cfg, CRED).catch((e: Error) => e.message);
    expect(e1).toBe('vault login failed: HTTP 401');
    await new Promise<void>((r) => server!.close(() => r()));
    const b = await fakeVault({ secretStatus: 404 });
    const e2 = await fetchSecret(b.cfg, CRED).catch((e: Error) => e.message);
    expect(e2).toMatch(/failed: HTTP 404$/);
    expect(e1 + e2).not.toContain(CRED.clientSecret);
  });

  it('rejects an empty secret', async () => {
    const { cfg } = await fakeVault({ value: '  ' });
    await expect(fetchSecret(cfg, CRED)).rejects.toThrow(/is empty/);
  });
});

describe('vault: configuration from the environment', () => {
  it('builds each target only from env variables', () => {
    expect(botTokenTarget(ENV)).toEqual({
      cfg: { baseUrl: 'https://vault.example.test', workspaceId: '00000000-0000-4000-8000-000000000001', environment: 'test-env', secretPath: '/example-app', key: 'EXAMPLE_BOT_TOKEN' },
      keychainItem: 'example-keychain-item',
    });
    expect(lensKeyTarget(ENV).cfg.key).toBe('EXAMPLE_LENS_KEY');
    const stt = groqKeyTarget(ENV);
    expect(stt.cfg).toEqual({ baseUrl: 'https://vault.example.test', workspaceId: '00000000-0000-4000-8000-000000000002', environment: 'test-env', secretPath: '/example-stt', key: 'EXAMPLE_STT_KEY' });
    expect(stt.keychainItem).toBe('example-keychain-stt-item');
    expect(groqKeyTarget({ ...ENV, VAULT_STT_ENV: 'other' }).cfg.environment).toBe('other');
  });

  it('names every missing variable and the direct alternative', () => {
    const { VAULT_URL: _u, KEYCHAIN_BOT_ITEM: _k, ...partial } = ENV;
    expect(() => botTokenTarget(partial)).toThrow('bot token: set SAID_DONE_BOT_TOKEN, or the vault settings (missing: VAULT_URL, KEYCHAIN_BOT_ITEM; see .env.example)');
    expect(() => groqKeyTarget({})).toThrow(/SAID_DONE_GROQ_KEY.*missing: VAULT_URL, VAULT_STT_PROJECT_ID, VAULT_STT_ENV, VAULT_STT_PATH, VAULT_STT_NAME, KEYCHAIN_STT_ITEM/);
    expect(() => lensKeyTarget({ ...ENV, VAULT_LENS_KEY_NAME: '  ' })).toThrow(/missing: VAULT_LENS_KEY_NAME;/);
  });
});

describe('vault: getBotToken / getLensKey / getGroqKey', () => {
  const never = async () => {
    throw new Error('Keychain must not be touched');
  };

  it('a direct value in the environment is used as is, no Keychain, no vault', async () => {
    const env = { SAID_DONE_BOT_TOKEN: ' 42:direct-bot-token-value-abcdef ', SAID_DONE_GROQ_KEY: 'gsk_direct_example_key_000000', SAID_DONE_LENS_KEY: 'a'.repeat(40) };
    expect(await getBotToken({ env, exec: never })).toBe('42:direct-bot-token-value-abcdef');
    expect(await getGroqKey({ env, exec: never })).toBe('gsk_direct_example_key_000000');
    expect(await getLensKey({ env, exec: never })).toBe('a'.repeat(40));
    await expect(getBotToken({ env: { SAID_DONE_BOT_TOKEN: 'nope' }, exec: never })).rejects.toThrow('SAID_DONE_BOT_TOKEN does not look like a bot token');
  });

  it('without a direct value reads the vault with the configured Keychain item', async () => {
    const { baseUrl, seen } = await fakeVault();
    const token = await getBotToken({ env: { ...ENV, VAULT_URL: baseUrl }, exec: keychain('example-keychain-item') });
    expect(token).toBe('42:secret-bot-token-value-xyz');
    expect(new URL(seen.secretUrl!, 'http://x').pathname).toBe('/api/v3/secrets/raw/EXAMPLE_BOT_TOKEN');
  });

  it('Groq: other project and Keychain item; a bad-looking value is refused', async () => {
    const { baseUrl, seen } = await fakeVault({ value: 'gsk_vault_example_key_0000000' });
    const key = await getGroqKey({ env: { ...ENV, VAULT_URL: baseUrl }, exec: keychain('example-keychain-stt-item') });
    expect(key).toBe('gsk_vault_example_key_0000000');
    const q = Object.fromEntries(new URL(seen.secretUrl!, 'http://x').searchParams);
    expect(q).toEqual({ workspaceId: '00000000-0000-4000-8000-000000000002', environment: 'test-env', secretPath: '/example-stt' });
    await expect(getLensKey({ env: { ...ENV, VAULT_URL: baseUrl }, exec: keychain('example-keychain-item') })).rejects.toThrow(
      'vault secret EXAMPLE_LENS_KEY does not look like a long url-safe key',
    );
  });

  it('nothing configured: a clear error before any Keychain or network call', async () => {
    await expect(getBotToken({ env: {}, exec: never })).rejects.toThrow(/set SAID_DONE_BOT_TOKEN, or the vault settings \(missing: VAULT_URL/);
  });
});

describe('vault: .env.local', () => {
  it('fills only unset variables', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sd-env-'));
    const file = join(dir, '.env.local');
    writeFileSync(file, '# comment\nVAULT_URL=https://vault.example.test\nVAULT_ENV=from-file\n');
    const target: Env = { VAULT_ENV: 'from-shell' };
    expect(loadLocalEnv(file, target)).toBe(1);
    expect(target).toEqual({ VAULT_ENV: 'from-shell', VAULT_URL: 'https://vault.example.test' });
    expect(loadLocalEnv(join(dir, 'absent'), target)).toBe(0);
  });
});
