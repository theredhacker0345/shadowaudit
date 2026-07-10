import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock cosmiconfig so tests do not need real files on disk.
const mockSearch = vi.fn();
vi.mock('cosmiconfig', () => ({
  cosmiconfig: () => ({
    search: mockSearch,
  }),
}));

import { loadConfig } from '../src/config';

beforeEach(() => {
  mockSearch.mockReset();
});

describe('loadConfig', () => {
  it('returns defaults when no flags and no config file', async () => {
    mockSearch.mockResolvedValueOnce(null);

    const config = await loadConfig({});

    expect(config.dir).toBe(process.cwd());
    expect(config.format).toBe('table');
    expect(config.failOn).toBe('critical');
    expect(config.authPatterns).toBeDefined();
    expect(config.ignore).toBeDefined();
  });

  it('CLI flags override file config values', async () => {
    mockSearch.mockResolvedValueOnce({
      config: {
        spec: './file-openapi.json',
        format: 'sarif',
        failOn: 'high',
      },
      filepath: '/fake/.shadowaudit.yml',
      isEmpty: false,
    });

    const config = await loadConfig({ format: 'table' });

    // CLI flag wins
    expect(config.format).toBe('table');
    // File values preserved when CLI flag absent
    expect(config.spec).toBe('./file-openapi.json');
    expect(config.failOn).toBe('high');
  });

  it('authPatterns default array has exactly 10 items', async () => {
    mockSearch.mockResolvedValueOnce(null);

    const config = await loadConfig({});

    expect(config.authPatterns).toHaveLength(10);
  });

  it('ignore default array includes node_modules', async () => {
    mockSearch.mockResolvedValueOnce(null);

    const config = await loadConfig({});

    expect(config.ignore).toContain('node_modules');
  });
});
