import { normalizeApiBase } from '../shared/sites.ts';
import type { ExtensionConfig } from '../shared/types.ts';

const STORAGE_KEY = 'tuimao_extension_config';

export const DEFAULT_CONFIG: ExtensionConfig = {
  apiBase: 'http://127.0.0.1:3888',
  token: '',
};

export async function loadConfig(): Promise<ExtensionConfig> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY] as Partial<ExtensionConfig> | undefined;
  return {
    apiBase: normalizeApiBase(stored?.apiBase || DEFAULT_CONFIG.apiBase),
    token: (stored?.token || '').trim(),
  };
}

export async function saveConfig(config: ExtensionConfig): Promise<ExtensionConfig> {
  const normalized: ExtensionConfig = {
    apiBase: normalizeApiBase(config.apiBase),
    token: (config.token || '').trim(),
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  return normalized;
}
