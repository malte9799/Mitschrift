/** Ohne weitere Abhängigkeiten, damit Menüleiste und Layout die Konnektoren nicht mitladen. */
export const OPEN_AI_EVENT = 'mitschrift:open-ai';
export const toggleAssistant = () => window.dispatchEvent(new Event(OPEN_AI_EVENT));
