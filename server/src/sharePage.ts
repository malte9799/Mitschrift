/**
 * Freigabe-Links `/s/<id>#k=…`: GitHub Pages kennt diese Adressen nicht (Status 404 über 404.html). Der Worker liefert
 * deshalb die App-Seite mit Status 200 aus. Der Schlüssel steht im Fragment und kommt hier nie an; `no-referrer`
 * verhindert zusätzlich, dass die Adresse an eingebettete Inhalte weitergegeben wird.
 */
export async function sharePage(url: URL, fetcher: typeof fetch = fetch): Promise<Response> {
  const page = await fetcher(new URL('/index.html', url.origin).toString(), { cf: { cacheTtl: 300 } } as RequestInit);
  if (!page.ok) return new Response('Seite nicht erreichbar', { status: 502 });
  const headers = new Headers({ 'Content-Type': page.headers.get('Content-Type') ?? 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Referrer-Policy': 'no-referrer' });
  return new Response(page.body, { status: 200, headers });
}
