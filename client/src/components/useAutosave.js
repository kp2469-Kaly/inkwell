import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export const DEBOUNCE_MS = 700;

const isEmpty = (o) => Object.keys(o).length === 0;

/**
 * Queues title/content changes and persists them with optimistic concurrency.
 *
 * - One request in flight at a time; edits made during a save are merged and sent next.
 * - Failed saves keep their changes and can be retried.
 * - A 409 pauses saving and keeps local edits until the user resolves the conflict
 *   by keeping their version (overwrite) or taking the latest one.
 *
 * `save(changes, version)` must resolve to the saved document or reject with
 * an error carrying `status` (and `body.current` for 409).
 */
export function useAutosave(save, initialVersion, { onSaved, onConflict } = {}) {
  const version = useRef(initialVersion);
  const pending = useRef({});
  const inFlight = useRef(false);
  const conflicted = useRef(false);
  const timer = useRef(null);
  const latest = useRef({ save, onSaved, onConflict });
  latest.current = { save, onSaved, onConflict };

  const [status, setStatus] = useState('saved');
  const [error, setError] = useState('');

  const schedule = useRef(() => {});

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = null;
    if (inFlight.current || conflicted.current || isEmpty(pending.current)) return;

    const changes = pending.current;
    pending.current = {};
    inFlight.current = true;
    setStatus('saving');
    try {
      const doc = await latest.current.save(changes, version.current);
      version.current = doc.version;
      latest.current.onSaved?.(doc);
      setError('');
      setStatus(isEmpty(pending.current) ? 'saved' : 'dirty');
    } catch (err) {
      pending.current = { ...changes, ...pending.current };
      if (err.status === 409) {
        conflicted.current = true;
        setStatus('conflict');
        latest.current.onConflict?.(err.body?.current);
      } else {
        setError(err.message);
        setStatus('error');
      }
    } finally {
      inFlight.current = false;
    }
    if (!conflicted.current && !isEmpty(pending.current) && !timer.current) schedule.current();
  }, []);

  schedule.current = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; flush(); }, DEBOUNCE_MS);
  };

  const queue = useCallback((changes) => {
    pending.current = { ...pending.current, ...changes };
    if (conflicted.current) return;
    setStatus('dirty');
    schedule.current();
  }, []);

  /** Adopt a server state (remote update or "use theirs"), discarding local changes. */
  const reset = useCallback((nextVersion) => {
    clearTimeout(timer.current);
    timer.current = null;
    pending.current = {};
    conflicted.current = false;
    version.current = nextVersion;
    setError('');
    setStatus('saved');
  }, []);

  /** Keep local edits and write them over the given server version. */
  const overwrite = useCallback((serverVersion) => {
    conflicted.current = false;
    version.current = serverVersion;
    return flush();
  }, [flush]);

  const isIdle = useCallback(
    () => !inFlight.current && !conflicted.current && isEmpty(pending.current),
    [],
  );

  useEffect(() => {
    const warn = (e) => { if (!isEmpty(pending.current) || inFlight.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      flush();
    };
  }, [flush]);

  return useMemo(
    () => ({ status, error, queue, flush, reset, overwrite, isIdle, version }),
    [status, error, queue, flush, reset, overwrite, isIdle],
  );
}
