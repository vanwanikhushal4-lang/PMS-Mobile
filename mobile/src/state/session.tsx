import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { apiConfig } from '../config/env';
import type { AuthStep, Grant } from '../domain/auth/auth.contract';
import { AuthError } from '../domain/errors';
import { apiClient } from '../services/api/client';
import { resumePushDevice, silencePushDevice, suspendPushDevice } from '../services/notifications/push-device';
import { canPersistSession, loadStoredGrant, saveStoredGrant } from '../services/storage/session-storage';

type Active = { grant: Grant; session: Extract<AuthStep, { kind: 'authenticated' }> };
type State = { kind: 'starting' | 'restore-unavailable' | 'signed-out' } | ({ kind: 'active' } & Active);

const Session = createContext<{
  state: State;
  accept: (active: Active) => void;
  expire: (sessionToken: string) => void;
  signOut: () => Promise<void>;
  retryRestore: () => void;
  discardRestore: () => void;
} | null>(null);

const sessionEndpoint = apiConfig?.authUrl;
const canVault = canPersistSession(sessionEndpoint);

export function SessionProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<State>({ kind: 'starting' });
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const active = useRef<Active | null>(null);
  const storageQueue = useRef(Promise.resolve());

  const save = useCallback((value: Grant | null) => {
    if (!canVault || !sessionEndpoint) return;
    storageQueue.current = storageQueue.current
      .then(() => saveStoredGrant(sessionEndpoint.href, value))
      .catch(() => {});
  }, []);

  const clear = useCallback(() => {
    if (active.current) silencePushDevice(active.current.grant);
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
      if (!canVault || !sessionEndpoint || !apiClient) {
        clear();
        return;
      }

      let grant: Grant | null;
      try {
        grant = await loadStoredGrant(sessionEndpoint.href);
      } catch {
        if (!controller.signal.aborted) setState({ kind: 'signed-out' });
        return;
      }

      if (controller.signal.aborted) return;
      if (!grant) {
        clear();
        return;
      }

      try {
        const session = await apiClient.session(grant, controller.signal);
        if (!controller.signal.aborted) accept({ grant, session });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof AuthError && error.code === 'expired') {
          clear();
        } else {
          setState({ kind: 'restore-unavailable' });
        }
      }
    };
    void bootstrap();
    return () => controller.abort();
  }, [accept, clear, restoreAttempt]);

  useEffect(() => {
    if (state.kind !== 'active') return;
    const left = Math.max(0, state.session.expiresAt - Date.now());
    const timer = setTimeout(() => {
      if (active.current?.grant.sessionToken === state.grant.sessionToken) clear();
    }, Math.min(left, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [clear, state]);

  useEffect(() => {
    let refresh: AbortController | undefined;
    const sub = AppState.addEventListener('change', (appState) => {
      if (appState === 'background') {
        refresh?.abort();
        return;
      }
      if (appState !== 'active' || !active.current || !apiClient) return;
      const current = active.current;
      if (current.session.expiresAt <= Date.now()) {
        clear();
        return;
      }
      refresh?.abort();
      const request = new AbortController();
      refresh = request;
      void apiClient.session(current.grant, request.signal).then((session) => {
        if (request.signal.aborted || active.current !== current) return;
        if (session.identity.companyCode !== current.session.identity.companyCode
          || session.identity.username !== current.session.identity.username) {
          clear();
        } else {
          accept({ grant: current.grant, session });
        }
      }).catch((error: unknown) => {
        if (!request.signal.aborted && active.current === current && error instanceof AuthError && error.code === 'expired') {
          clear();
        }
      });
    });
    return () => {
      refresh?.abort();
      sub.remove();
    };
  }, [accept, clear]);

  const signOut = useCallback(async () => {
    const grant = active.current?.grant;
    if (!grant || !apiClient) {
      clear();
      return;
    }
    try {
      await suspendPushDevice(grant).catch(() => {});
      await apiClient.signOut(grant);
    } catch (error) {
      if (!(error instanceof AuthError && error.code === 'expired')) {
        resumePushDevice(grant);
        throw error;
      }
    }
    if (active.current?.grant.sessionToken === grant.sessionToken) clear();
  }, [clear]);

  return (
    <Session.Provider value={{ state, accept, expire, signOut, retryRestore, discardRestore: clear }}>
      {children}
    </Session.Provider>
  );
}

export function useSession() {
  const value = useContext(Session);
  if (!value) throw new Error('SessionProvider is missing');
  return value;
}
