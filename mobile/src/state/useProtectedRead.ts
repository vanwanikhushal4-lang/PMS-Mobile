import { useEffect, useState } from 'react';
import type { Grant } from '../domain/auth/auth.contract';
import { AuthError } from '../domain/errors';
import { useFocusedForeground } from '../theme/motion';
import { useSession } from './session';

type Read<T> = (grant: Grant, signal: AbortSignal) => Promise<T>;
type ReadState<T> = { kind: 'loading' } | { kind: 'ready'; data: T } | { kind: 'error'; code?: AuthError['code'] };

export function useProtectedRead<T>(read: Read<T>, version = 0) {
  const { state, expire } = useSession();
  const active = state.kind === 'active';
  const sessionToken = active ? state.grant.sessionToken : null;
  const expiresAt = active ? state.grant.expiresAt : 0;
  const focused = useFocusedForeground();
  const [revision, setRevision] = useState(0);
  const [settled, setSettled] = useState<{
    read: Read<T>;
    token: string;
    revision: number;
    version: number;
    result: ReadState<T>;
    lastReady: T | null;
  } | null>(null);

  useEffect(() => {
    if (!sessionToken || !focused) return;
    const request = new AbortController();
    const finish = (result: ReadState<T>) => {
      if (!request.signal.aborted) {
        setSettled((previous) => ({
          read,
          token: sessionToken,
          revision,
          version,
          result,
          lastReady: result.kind === 'ready'
            ? result.data
            : result.kind === 'error' && (result.code === 'forbidden' || result.code === 'not-found')
              ? null
              : previous?.read === read && previous.token === sessionToken ? previous.lastReady : null,
        }));
      }
    };
    void read({ sessionToken, expiresAt }, request.signal)
      .then((data) => finish({ kind: 'ready', data }))
      .catch((error: unknown) => {
        if (request.signal.aborted) return;
        const code = error instanceof AuthError ? error.code : undefined;
        if (code === 'expired') expire(sessionToken);
        else finish({ kind: 'error', code });
      });
    return () => request.abort();
  }, [expire, expiresAt, focused, read, revision, sessionToken, version]);

  const sameRead = settled?.read === read && settled.token === sessionToken;
  const result: ReadState<T> = sameRead && settled.revision === revision && settled.version === version
    ? settled.result : { kind: 'loading' };
  return {
    result,
    lastReady: sameRead ? settled.lastReady : null,
    reload: () => setRevision((current) => current + 1),
  };
}
