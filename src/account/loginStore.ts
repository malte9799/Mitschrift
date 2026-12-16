/** Kleiner Speicher, um den Anmelde-Dialog von überall zu öffnen (`<AccountHost />` zeigt ihn). */
let open = false;
let reason: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openLogin(why?: string) {
  open = true;
  reason = why ?? null;
  emit();
}

export function closeLogin() {
  open = false;
  reason = null;
  emit();
}

export const loginState = () => ({ open, reason });
export function subscribeLogin(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
