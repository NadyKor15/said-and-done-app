import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_VAULT, fetchSecret, readKeychainCredential, type VaultConfig } from '../server/src/vault.ts';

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
      res.end(JSON.stringify({ secret: { secretKey: 'VAULT_KEY_BOT', secretValue: opts.value ?? '42:secret-bot-token-value-xyz\n' } }));
    });
  });
  await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
  const cfg: VaultConfig = { ...DEFAULT_VAULT, baseUrl: `http://127.0.0.1:${(server!.address() as AddressInfo).port}` };
  return { cfg, seen };
}

describe('vault: Keychain credential', () => {
  it('parses clientId/clientSecret from the Keychain item', async () => {
    const exec = async (file: string, args: string[]) => {
      expect(file).toBe('security');
      expect(args).toEqual(['find-generic-password', '-s', 'KEYCHAIN_ITEM', '-w']);
      return { stdout: JSON.stringify({ identityId: 'x', ...CRED }) + '\n' };
    };
    expect(await readKeychainCredential(exec)).toEqual(CRED);
  });

  it('fails clearly without echoing the item content', async () => {
    const bad = async () => ({ stdout: 'not-json client-secret-test-value' });
    await expect(readKeychainCredential(bad)).rejects.toThrow(/is not JSON$/);
    const missing = async () => ({ stdout: JSON.stringify({ clientId: 'a' }) });
    await expect(readKeychainCredential(missing)).rejects.toThrow(/no clientId\/clientSecret/);
    const err = await readKeychainCredential(bad).catch((e: Error) => e.message);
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
    expect(url.pathname).toBe('/api/v3/secrets/raw/VAULT_KEY_BOT');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      workspaceId: '00000000-0000-0000-0000-000000000000',
      environment: 'env',
      secretPath: '/vault-path',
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
