/** What /api/debug/keys may say about a key: whether it is set and roughly which one. */
export interface KeyInfo {
  hasKey: boolean;
  keyLen: number;
  keyPrefix: string;
}

export function getKeyInfo(value: string | undefined): KeyInfo {
  if (!value || value.trim().length === 0) {
    return { hasKey: false, keyLen: 0, keyPrefix: '' };
  }
  const trimmed = value.trim();
  return {
    hasKey: true,
    keyLen: trimmed.length,
    keyPrefix: trimmed.substring(0, 4)
  };
}
