/** Versand der Anmeldecodes. Hinter einer kleinen Schnittstelle, damit sich der Anbieter tauschen lässt. */

export interface Mailer {
  sendOtp(to: string, code: string): Promise<void>;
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

export function createMailer(env: MailEnv, fetchFn: typeof fetch = fetch): Mailer {
  if (!env.RESEND_API_KEY) {
    // Entwicklung: kein Versand, der Code steht im Log von `wrangler dev`.
    return {
      async sendOtp(to, code) {
        console.log(`[Mitschrift] Anmeldecode für ${to}: ${code}`);
      },
    };
  }
  const key = env.RESEND_API_KEY;
  return {
    async sendOtp(to, code) {
      const mail = otpMail(code);
      const res = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.MAIL_FROM ?? 'Mitschrift <anmelden@notes.maltee.dev>', to: [to], ...mail }),
      });
      if (!res.ok) throw new Error(`Mailversand fehlgeschlagen (${res.status})`);
    },
  };
}
