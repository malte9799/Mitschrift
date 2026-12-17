import { useEffect, useState } from 'react';
import type * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import { getActiveAdapter } from '@/storage';
import { getEngine, startSync, syncConfigured } from '.';

export interface NoteCollab {
  doc: Y.Doc;
  awareness: Awareness;
}

/**
 * Y.Doc der Notiz für den Editor. `undefined`: Sync aus (Editor wie bisher) · `null`: wird geladen · sonst bereit.
 * Läuft ohne Netz, sobald der lokale Zustand geladen ist.
 */
export function useNoteCollab(id: string): NoteCollab | null | undefined {
  const [state, setState] = useState<NoteCollab | null | undefined>(syncConfigured() ? null : undefined);
  useEffect(() => {
    if (!syncConfigured()) return setState(undefined);
    let cancelled = false;
    let release: (() => void) | undefined;
    (async () => {
      await startSync();
      const engine = getEngine();
      if (!engine) return !cancelled && setState(undefined);
      await engine.ready;
      // Noch nicht hochgeladene Notiz jetzt anlegen – sonst begänne der Editor leer und das spätere Seeding verdoppelte den Text.
      if (!engine.hasNote(id)) {
        const note = await getActiveAdapter().getNote(id);
        if (note) await engine.seedNotes([note], false);
      }
      const open = await engine.openNote(id);
      if (cancelled) return open.release();
      release = open.release;
      setState({ doc: open.doc, awareness: open.awareness });
    })().catch((err) => {
      console.error('Mitschrift Sync:', err);
      if (!cancelled) setState(undefined);
    });
    return () => {
      cancelled = true;
      release?.();
    };
  }, [id]);
  return state;
}
