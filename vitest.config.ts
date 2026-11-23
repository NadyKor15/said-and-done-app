import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Tests never reach the network: the Bot API and the vault are fake local servers.
    environment: 'node',
    testTimeout: 10_000,
  },
});
