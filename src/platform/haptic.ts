import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './index';

/**
 * Kurzer Tick, wenn beim Ziehen etwas einrastet. Mac-App: Force-Touch-Trackpad (AppKit), Android: Vibration.
 * Browser auf dem Mac und iPhone/iPad bieten dafür keine Schnittstelle – dort passiert nichts.
 */
export function haptic() {
  if (isTauri && navigator.userAgent.includes('Mac')) void invoke('haptic').catch(() => {});
  else navigator.vibrate?.(8);
}
