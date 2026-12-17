import { useEffect, useState } from 'react';
import type * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import { getActiveAdapter } from '@/storage';
import { getEngine, startSync, syncConfigured } from '.';
import { openSharedForEditor, sharedLocally } from './sharing';

export interface NoteCollab {
  doc: Y.Doc;
  awareness: Awareness;
}

/**
 * Y.Doc der Notiz für den Editor. `undefined`: Sync aus (Editor wie bisher) · `null`: wird geladen · sonst bereit.
 * Läuft ohne Netz, sobald der lokale Zustand geladen ist.
 */
export function useNoteCollab(id: string): NoteCollab | null | undefined {
  const [state, setState] = useState<NoteCollab | null | undefined>(syncConfigured() || sharedLocally(id) ? null : undefined);
  useEffect(() => {
    let cancelled = false;
    let release: (() => void) | undefined;
    if (!syncConfigured()) {
      if (!sharedLocally(id)) return setState(undefined);
      // Vault ohne Sync, Notiz geteilt: direkt am geteilten Dokument arbeiten.
      void openSharedForEditor(id)
        .then((open) => {
          if (!open) return !cancelled && setState(undefined);
          if (cancelled) return open.release();
          release = open.release;
          setState({ doc: open.doc, awareness: open.awareness });
        })
        .catch(() => !cancelled && setState(undefined));
      return () => {
        cancelled = true;
        release?.();
      };
    }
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
