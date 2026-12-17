import { createContext, useContext, useEffect, useRef } from 'react';

export type RefreshHandler = () => Promise<void> | void;

export type RefreshRegistry = {
  register: (handler: RefreshHandler) => () => void;
};

export const RefreshScopeContext = createContext<RefreshRegistry | null>(null);

/**
 * Creates a screen-level refresh coordinator tracking mounted data refreshers.
 */
export function createRefreshRegistry(onPresenceChange?: (hasHandlers: boolean) => void) {
  const handlers = new Set<RefreshHandler>();
  const registry: RefreshRegistry = {
    register(handler) {
      handlers.add(handler);
      onPresenceChange?.(handlers.size > 0);
      return () => {
        handlers.delete(handler);
        onPresenceChange?.(handlers.size > 0);
      };
    },
  };
  async function runAll(extra?: RefreshHandler) {
    const tasks = [
      ...(extra ? [Promise.resolve().then(() => extra())] : []),
      ...Array.from(handlers, (handler) => Promise.resolve().then(() => handler())),
    ];
    await Promise.allSettled(tasks);
  }
  return { registry, runAll, size: () => handlers.size };
}

/**
 * Registers a reload callback with the nearest enclosing Screen refresh scope.
 */
export function useRegisterScreenRefresh(handler: RefreshHandler | null) {
  const registry = useContext(RefreshScopeContext);
  const latest = useRef(handler);
  const active = handler !== null;

  useEffect(() => {
    latest.current = handler;
  }, [handler]);

  useEffect(() => {
    if (!registry || !active) return;
    const stableHandler: RefreshHandler = () => latest.current?.();
    return registry.register(stableHandler);
  }, [active, registry]);
}
