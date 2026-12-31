// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const writes = vi.hoisted(() => [] as object[]);
vi.mock('@/storage', () => ({
  storage: {
    getNote: async () => ({ id: 'n', title: 'alt', tags: [] }),
    updateNote: async (_id: string, patch: object) => void writes.push(patch),
  },
}));
vi.mock('./useNotes', () => ({ notifyNotesChanged: () => {} }));
vi.mock('@/app/draftNotes', () => ({ touchDraft: () => {} }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const { applyOutsidePatch, useNote } = await import('./useNote');

afterEach(() => vi.useRealTimers());

describe('applyOutsidePatch', () => {
  it('gewinnt gegen eine ungespeicherte Eingabe und beendet „Speichert …“', async () => {
    vi.useFakeTimers();
    let hook!: ReturnType<typeof useNote>;
    function Probe() {
      hook = useNote('n');
      return null;
    }
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(Probe)));
    act(() => hook.save({ title: 'getippt' }));
    expect(hook.saved).toBe(false);
    act(() => applyOutsidePatch('n', { title: 'vom Agenten' }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(1000)));
    expect(hook.note?.title).toBe('vom Agenten');
    expect(hook.saved).toBe(true);
    expect(writes).toEqual([]);
    act(() => root.unmount());
  });
});
