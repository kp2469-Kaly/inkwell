import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';

const DEBOUNCE_MS = 700;

/**
 * Queues title/content changes and saves them with optimistic concurrency.
 * Only one request is in flight at a time; edits made during a save are
 * merged and sent right after it completes.
 */
export function useAutosave(id, initialVersion, { onSaved, onConflict }) {
  const version = useRef(initialVersion);
  const pending = useRef({});
  const inFlight = useRef(false);
  const timer = useRef(null);
  const handlers = useRef({ onSaved, onConflict });
  handlers.current = { onSaved, onConflict };
  const [status, setStatus] = useState('saved');
  const [error, setError] = useState('');

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (inFlight.current || Object.keys(pending.current).length === 0) return;
    const changes = pending.current;
    pending.current = {};
    inFlight.current = true;
    setStatus('saving');
    try {
      const doc = await api.updateDocument(id, { ...changes, version: version.current });
      version.current = doc.version;
      handlers.current.onSaved?.(doc);
      setError('');
      setStatus(Object.keys(pending.current).length ? 'dirty' : 'saved');
    } catch (err) {
      if (err.status === 409) {
        setStatus('conflict');
        handlers.current.onConflict?.(err.body.current);
      } else {
        pending.current = { ...changes, ...pending.current };
        setError(err.message);
        setStatus('error');
      }
    } finally {
      inFlight.current = false;
    }
    if (Object.keys(pending.current).length && !timer.current) schedule();
  }, [id]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; flush(); }, DEBOUNCE_MS);
  }, [flush]);

  const queue = useCallback((changes) => {
    pending.current = { ...pending.current, ...changes };
    setStatus((s) => (s === 'conflict' ? s : 'dirty'));
    schedule();
  }, [schedule]);

  const reset = useCallback((nextVersion) => {
    pending.current = {};
    version.current = nextVersion;
    setStatus('saved');
    setError('');
  }, []);

  const isIdle = useCallback(() => !inFlight.current && Object.keys(pending.current).length === 0, []);

  useEffect(() => {
    const warn = (e) => { if (!isIdle()) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      flush();
    };
  }, [flush, isIdle]);

  return useMemo(
    () => ({ status, error, queue, flush, reset, isIdle, version }),
    [status, error, queue, flush, reset, isIdle],
  );
}
