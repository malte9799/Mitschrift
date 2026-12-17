/** Versand der Anmeldecodes. Hinter einer kleinen Schnittstelle, damit sich der Anbieter tauschen lässt. */

export interface Mailer {
  sendOtp(to: string, code: string): Promise<void>;
  /** Hinweis an den Besitzer: Die Bereiche werden zum angegebenen Zeitpunkt gelöscht, wenn kein Abo mehr besteht. */
  sendDeletionWarning(to: string, deleteAt: number): Promise<void>;
}

export interface MailEnv {
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
}

export function otpMail(code: string) {
  return {
    subject: `Dein Mitschrift-Code: ${code}`,
    text: `Dein Code für Mitschrift lautet ${code}.\n\nEr ist 5 Minuten gültig. Wenn du dich nicht anmelden wolltest, kannst du diese Mail ignorieren.`,
    html: `<p>Dein Code für Mitschrift lautet</p><p style="font-size:28px;letter-spacing:4px;font-weight:600">${code}</p><p>Er ist 5 Minuten gültig. Wenn du dich nicht anmelden wolltest, kannst du diese Mail ignorieren.</p>`,
  };
}

export function deletionWarningMail(deleteAt: number) {
  const date = new Date(deleteAt).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Berlin' });
  const body = `Dein Mitschrift-Abo ist beendet. Deine Sync-Bereiche sind seitdem pausiert und werden am ${date} samt allen Inhalten auf dem Server gelöscht, sofern du bis dahin nicht wieder ein Abo abschließt. Lokale Kopien auf deinen Geräten bleiben erhalten.`;
  return {
    subject: 'Mitschrift: Deine Sync-Bereiche werden bald gelöscht',
    text: `${body}\n\nWenn du das nicht möchtest, schließe in Mitschrift unter Einstellungen → Konto ein Abo ab.`,
    html: `<p>${body}</p><p>Wenn du das nicht möchtest, schließe in Mitschrift unter Einstellungen → Konto ein Abo ab.</p>`,
  };
}

export function createMailer(env: MailEnv, fetchFn: typeof fetch = fetch): Mailer {
  if (!env.RESEND_API_KEY) {
    // Entwicklung: kein Versand, der Code steht im Log von `wrangler dev`.
    return {
      async sendOtp(to, code) {
        console.log(`[Mitschrift] Anmeldecode für ${to}: ${code}`);
      },
      async sendDeletionWarning(to, deleteAt) {
        console.log(`[Mitschrift] Löschwarnung für ${to}: ${new Date(deleteAt).toISOString()}`);
      },
    };
  }
  const key = env.RESEND_API_KEY;
  const send = async (to: string, mail: { subject: string; text: string; html: string }) => {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM ?? 'Mitschrift <anmelden@notes.maltee.dev>', to: [to], ...mail }),
    });
    if (!res.ok) throw new Error(`Mailversand fehlgeschlagen (${res.status})`);
  };
  return {
    sendOtp: (to, code) => send(to, otpMail(code)),
    sendDeletionWarning: (to, deleteAt) => send(to, deletionWarningMail(deleteAt)),
  };
}
