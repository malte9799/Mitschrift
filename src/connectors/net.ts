import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

/**
 * Netzwerkzugriff über das Rust-Backend der App: keine CORS-Schranken, und ohne `Origin`-Kopf –
 * AnkiConnect und Ollama weisen fremde Ursprünge sonst ab.
 */
export const netFetch: typeof fetch = (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set('Origin', '');
  return tauriFetch(input, { ...init, headers });
};

/** Antwort prüfen und als JSON lesen; Fehlermeldungen der Dienste weiterreichen. */
export async function readJson<T>(res: Response, service: string): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let detail = body.slice(0, 200);
    try {
      const json = JSON.parse(body) as { error?: { message?: string } | string; message?: string };
      detail = (typeof json.error === 'string' ? json.error : json.error?.message) ?? json.message ?? detail;
    } catch {
      /* kein JSON */
    }
    throw new Error(`${service} antwortet mit ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  return (await res.json()) as T;
}
