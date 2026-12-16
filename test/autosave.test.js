// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEBOUNCE_MS, useAutosave } from '../client/src/components/useAutosave.js';

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

const httpError = (status, body) => Object.assign(new Error(body?.error ?? 'fail'), { status, body });

function setup(save, version = 1) {
  const onSaved = vi.fn();
  const onConflict = vi.fn();
  const hook = renderHook(() => useAutosave(save, version, { onSaved, onConflict }));
  return { ...hook, onSaved, onConflict };
}

const tick = () => act(() => vi.advanceTimersByTimeAsync(DEBOUNCE_MS));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useAutosave', () => {
  it('debounces rapid edits into one save with the latest values', async () => {
    const save = vi.fn(async (changes, version) => ({ version: version + 1 }));
    const { result } = setup(save);

    act(() => {
      result.current.queue({ content: '<p>a</p>' });
      result.current.queue({ title: 'T' });
      result.current.queue({ content: '<p>ab</p>' });
    });
    expect(result.current.status).toBe('dirty');
    await tick();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ content: '<p>ab</p>', title: 'T' }, 1);
    expect(result.current.status).toBe('saved');
    expect(result.current.version.current).toBe(2);
  });

  it('never runs two saves at once and sends edits made mid-save afterwards', async () => {
    const first = deferred();
    const save = vi.fn()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(async (_c, version) => ({ version: version + 1 }));
    const { result } = setup(save);

    act(() => result.current.queue({ content: '1' }));
    await tick();
    expect(result.current.status).toBe('saving');

    act(() => result.current.queue({ content: '2' }));
    await tick();
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => first.resolve({ version: 2 }));
    await tick();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith({ content: '2' }, 2);
    expect(result.current.status).toBe('saved');
  });

  it('keeps changes after a failure and retries them', async () => {
    const save = vi.fn()
      .mockRejectedValueOnce(httpError(0, { error: 'offline' }))
      .mockImplementationOnce(async (_c, version) => ({ version: version + 1 }));
    const { result } = setup(save);

    act(() => result.current.queue({ content: 'x' }));
    await tick();
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('offline');

    await act(() => result.current.flush());
    expect(save).toHaveBeenLastCalledWith({ content: 'x' }, 1);
    expect(result.current.status).toBe('saved');
  });

  it('pauses on conflict, keeps local edits, and can overwrite with them', async () => {
    const current = { version: 5, content: 'theirs' };
    const save = vi.fn()
      .mockRejectedValueOnce(httpError(409, { current }))
      .mockImplementationOnce(async (_c, version) => ({ version: version + 1 }));
    const { result, onConflict } = setup(save);

    act(() => result.current.queue({ content: 'mine' }));
    await tick();
    expect(result.current.status).toBe('conflict');
    expect(onConflict).toHaveBeenCalledWith(current);

    // Further typing during a conflict is kept but not sent.
    act(() => result.current.queue({ content: 'mine, more' }));
    await tick();
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.isIdle()).toBe(false);

    await act(() => result.current.overwrite(5));
    expect(save).toHaveBeenLastCalledWith({ content: 'mine, more' }, 5);
    expect(result.current.status).toBe('saved');
    expect(result.current.version.current).toBe(6);
  });

  it('discards local edits when the latest server version is taken', async () => {
    const save = vi.fn().mockRejectedValueOnce(httpError(409, { current: { version: 3 } }));
    const { result } = setup(save);

    act(() => result.current.queue({ content: 'mine' }));
    await tick();
    act(() => result.current.reset(3));

    expect(result.current.status).toBe('saved');
    expect(result.current.isIdle()).toBe(true);
    expect(result.current.version.current).toBe(3);
  });
});
