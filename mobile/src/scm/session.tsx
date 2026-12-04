import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, Platform } from 'react-native';
import { AuthError, restoreGrant, type Grant } from './auth-api';
import { authClient, authConfig, frontendPreview } from './auth-config';
import type { AuthStep } from './auth-contract';

type Active = { grant: Grant; session: Extract<AuthStep, { kind: 'authenticated' }> };
type State = { kind: 'starting' | 'restore-unavailable' | 'signed-out' } | ({ kind: 'active' } & Active);
const Session = createContext<{
  state: State; accept: (active: Active) => void; expire: (sessionToken: string) => void;
  signOut: () => Promise<void>; retryRestore: () => void; discardRestore: () => void;
} | null>(null);
const key = 'scm.mobile.session.v1';
const vault = Platform.OS !== 'web' && authConfig?.url.protocol === 'https:' && authConfig.fixture === false;
const sessionEndpoint = (authConfig?.mobileApiUrl ? new URL('auth/', authConfig.mobileApiUrl) : authConfig?.iosAuthUrl ?? authConfig?.url)?.href;

export function SessionProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<State>({ kind: 'starting' });
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const active = useRef<Active | null>(null);
  const storageQueue = useRef(Promise.resolve());
  const save = useCallback((value: Grant | null) => {
    if (!vault) return;
    storageQueue.current = storageQueue.current.then(async () => {
      if (value && sessionEndpoint) await SecureStore.setItemAsync(key, JSON.stringify({ endpoint: sessionEndpoint, ...value }), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      else await SecureStore.deleteItemAsync(key);
    }).catch(() => {});
  }, []);
  const clear = useCallback(() => {
    active.current = null;
    setState({ kind: 'signed-out' });
    save(null);
  }, [save]);
  const accept = useCallback((value: Active) => {
    const grant = { ...value.grant, expiresAt: value.session.expiresAt };
    const confirmed = { grant, session: value.session };
    active.current = confirmed;
    setState({ kind: 'active', ...confirmed });
    save(grant);
  }, [save]);
  const expire = useCallback((sessionToken: string) => {
    if (active.current?.grant.sessionToken === sessionToken) clear();
  }, [clear]);
  const retryRestore = useCallback(() => {
    setState({ kind: 'starting' });
    setRestoreAttempt((current) => current + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const bootstrap = async () => {
      try {
        if (frontendPreview && authClient) {
          const result = await authClient.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' }, controller.signal);
          if (!controller.signal.aborted) {
            if (result.kind === 'authenticated') accept(result);
            else clear();
          }
          return;
        }
        if (!vault || !sessionEndpoint || !authClient) { clear(); return; }
        const stored = await SecureStore.getItemAsync(key);
        if (controller.signal.aborted) return;
        const grant = stored ? restoreGrant(stored, sessionEndpoint) : null;
        if (!grant) { clear(); return; }
        const session = await authClient.session(grant, controller.signal);
        if (!controller.signal.aborted) accept({ grant, session });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (vault && !(error instanceof AuthError && error.code === 'expired')) setState({ kind: 'restore-unavailable' });
        else clear();
      }
    };
    void bootstrap();
    return () => controller.abort();
  }, [accept, clear, restoreAttempt]);
  useEffect(() => {
    if (state.kind !== 'active') return;
    const left = Math.max(0, state.session.expiresAt - Date.now());
    const timer = setTimeout(() => { if (active.current?.grant.sessionToken === state.grant.sessionToken) clear(); }, Math.min(left, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [clear, state]);
  useEffect(() => {
    let refresh: AbortController | undefined;
    const sub = AppState.addEventListener('change', (appState) => {
      if (appState === 'background') { refresh?.abort(); return; }
      if (appState !== 'active' || !active.current || !authClient) return;
      const current = active.current;
      if (current.session.expiresAt <= Date.now()) { clear(); return; }
      refresh?.abort();
      const request = new AbortController();
      refresh = request;
      void authClient.session(current.grant, request.signal).then((session) => {
        if (request.signal.aborted || active.current !== current) return;
        if (session.identity.companyCode !== current.session.identity.companyCode
            || session.identity.username !== current.session.identity.username) clear();
        else accept({ grant: current.grant, session });
      }).catch((error: unknown) => {
        if (!request.signal.aborted && active.current === current && error instanceof AuthError && error.code === 'expired') clear();
      });
    });
    return () => { refresh?.abort(); sub.remove(); };
  }, [accept, clear]);
  const signOut = useCallback(async () => {
    const grant = active.current?.grant;
    if (!grant || !authClient) { clear(); return; }
    try { await authClient.signOut(grant); }
    catch (error) { if (!(error instanceof AuthError && error.code === 'expired')) throw error; }
    if (active.current?.grant.sessionToken === grant.sessionToken) clear();
  }, [clear]);
  return <Session.Provider value={{ state, accept, expire, signOut, retryRestore, discardRestore: clear }}>{children}</Session.Provider>;
}

export function useSession() {
  const value = useContext(Session);
  if (!value) throw new Error('SessionProvider is missing');
  return value;
}
