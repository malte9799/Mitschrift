/**
 * Namespace eines Durable Objects in der EU-Jurisdiktion (Datenresidenz; die Jurisdiktion steckt in der Objekt-ID).
 * Nur in der lokalen Entwicklung (`ALLOW_LOCAL_ORIGINS=1`), wo workerd keine Jurisdiktionen kennt, gilt der normale Namespace.
 * Überall sonst wirft ein Fehler durch: Daten dürfen nie stillschweigend außerhalb der EU unter anderen IDs landen.
 */
export function euNamespace<T extends { jurisdiction(j: 'eu'): T }>(ns: T, env: { ALLOW_LOCAL_ORIGINS?: string }): T {
  try {
    return ns.jurisdiction('eu');
  } catch (e) {
    if (env.ALLOW_LOCAL_ORIGINS === '1') return ns;
    throw e;
  }
}
