import { useSyncExternalStore } from 'react';

/**
 * Aussehen eines Vaults auf diesem Gerät: eigenes Bild und – für Ordner – ein Anzeigename (der Ordner auf der
 * Festplatte behält seinen Namen). App-Speicher-Vaults werden direkt umbenannt (siehe `renameVault`).
 * Schlüssel: `folder:<Pfad>` oder `app:<ID>`.
 */
export interface VaultLook {
  /** Bild als Data-URL (klein gerechnet, siehe `imageToDataUrl`). */
  image?: string;
  /** Anzeigename eines Ordner-Vaults. */
  name?: string;
}

const KEY = 'mitschrift.vaultLook';
const listeners = new Set<() => void>();
let cache: Record<string, VaultLook> | null = null;

function read(): Record<string, VaultLook> {
  if (cache) return cache;
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    cache = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, VaultLook>) : {};
  } catch {
    cache = {};
  }
  return cache;
}

const EMPTY: VaultLook = {};
export const getVaultLook = (key: string): VaultLook => read()[key] ?? EMPTY;

export function setVaultLook(key: string, patch: Partial<VaultLook>) {
  const next: VaultLook = { ...getVaultLook(key), ...patch };
  for (const k of Object.keys(next) as (keyof VaultLook)[]) if (!next[k]) delete next[k];
  const all = { ...read() };
  if (Object.keys(next).length) all[key] = next;
  else delete all[key];
  cache = all;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* voll: Bild bleibt nur bis zum Neuladen */
  }
  listeners.forEach((l) => l());
}

export function useVaultLook(key: string): VaultLook {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => getVaultLook(key),
  );
}

/** Bild quadratisch zuschneiden und auf `size` px verkleinern – so bleibt es klein genug für den localStorage. */
export async function imageToDataUrl(file: File, size = 128): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Bild konnte nicht gelesen werden.');
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  bitmap.close();
  return canvas.toDataURL('image/png');
}
