import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { restoreGrant, type Grant } from '../../domain/auth/auth.contract.ts';

export { restoreGrant };

const STORAGE_KEY = 'scm.mobile.session.v1';

export function canPersistSession(endpoint: URL | undefined): boolean {
  if (!endpoint || Platform.OS === 'web') return false;
  return endpoint.protocol === 'https:' || endpoint.protocol === 'http:';
}

export async function loadStoredGrant(endpoint: string): Promise<Grant | null> {
  if (Platform.OS === 'web') return null;
  const raw = await SecureStore.getItemAsync(STORAGE_KEY);
  return raw ? restoreGrant(raw, endpoint) : null;
}

export async function saveStoredGrant(endpoint: string, grant: Grant | null): Promise<void> {
  if (Platform.OS === 'web') return;
  if (grant) {
    await SecureStore.setItemAsync(
      STORAGE_KEY,
      JSON.stringify({ endpoint, ...grant }),
      { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY },
    );
  } else {
    await SecureStore.deleteItemAsync(STORAGE_KEY);
  }
}
