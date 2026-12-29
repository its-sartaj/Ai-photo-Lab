import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getRemoveBgApiKey,
  setRemoveBgApiKey,
  resetRemoveBgApiKey,
  fetchRemoveBgAccount,
  DEFAULT_REMOVE_BG_API_KEY,
} from './removeBgService';

describe('removeBgService', () => {
  const store: Record<string, string> = {};
  const mockStorage = {
    getItem: (k: string) => store[k] || null,
    setItem: (k: string, v: string) => {
      store[k] = v;
    },
    removeItem: (k: string) => {
      delete store[k];
    },
    clear: () => {
      for (const k of Object.keys(store)) delete store[k];
    },
  };

  beforeEach(() => {
    mockStorage.clear();
    // @ts-ignore
    global.localStorage = mockStorage;
    // @ts-ignore
    global.window = { localStorage: mockStorage };
    vi.restoreAllMocks();
  });

  it('defaults to empty API key when no user key is configured', () => {
    const key = getRemoveBgApiKey();
    expect(key).toBe(DEFAULT_REMOVE_BG_API_KEY);
    expect(key).toBe('');
  });

  it('allows overriding API key via localStorage and resetting', () => {
    setRemoveBgApiKey('test-custom-api-key-12345');
    expect(getRemoveBgApiKey()).toBe('test-custom-api-key-12345');

    resetRemoveBgApiKey();
    expect(getRemoveBgApiKey()).toBe(DEFAULT_REMOVE_BG_API_KEY);
  });

  it('handles account fetch success correctly', async () => {
    const mockResponse = {
      data: {
        attributes: {
          credits: {
            total: 1,
            payg: 1,
            subscription: 0,
          },
          api: {
            free_calls: 50,
            sizes: 'all',
          },
        },
      },
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockResponse,
    } as any);

    const account = await fetchRemoveBgAccount('test-valid-api-key');
    expect(account.success).toBe(true);
    expect(account.credits.total).toBe(1);
    expect(account.credits.payg).toBe(1);
    expect(account.freeCalls).toBe(50);
  });

  it('handles account fetch errors gracefully', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      json: async () => ({
        errors: [{ title: 'Invalid API Key' }],
      }),
    } as any);

    const account = await fetchRemoveBgAccount('invalid-key');
    expect(account.success).toBe(false);
    expect(account.error).toBe('Invalid API Key');
    expect(account.credits.total).toBe(0);
  });
});
