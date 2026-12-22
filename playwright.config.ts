import {defineConfig} from '@playwright/test';

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	// On CI the github reporter also annotates the run with every test that passed only on retry.
	reporter: process.env.CI ? [['list'], ['github']] : 'list',
	// Two apps at once is only proven on Linux, where each run has its own display and keyring.
	workers: process.platform === 'linux' && process.env.CI ? 2 : 1,
	// Hosted runners stall now and then; a retry still reports the test as flaky.
	retries: process.env.CI ? 1 : 0,
	timeout: 30_000,
});
