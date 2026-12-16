import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { describeAgent } from './AccountSettings';
import { claimPairing, beginApproval, parsePairingLink, pollPairing, startPairing, type Approval, type PairingRequest } from './pairing';

/** Kamera-Scanner mit `BarcodeDetector` (nicht überall vorhanden; dann bleibt das Einfügen des Links). */
export const canScan = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

function QrScanner({ onResult, onError }: { onResult: (text: string) => void; onError: (message: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let stop = false;
    let stream: MediaStream | null = null;
    (async () => {
      try {
        const Detector = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        const detector = new Detector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (stop || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        const tick = async () => {
          if (stop || !video.current) return;
          const hit = (await detector.detect(video.current).catch(() => []))[0];
          if (hit?.rawValue) return onResult(hit.rawValue);
          window.setTimeout(() => void tick(), 250);
        };
        void tick();
      } catch {
        onError('Die Kamera ist nicht verfügbar. Füge stattdessen den Link ein.');
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onResult, onError]);
  return <video ref={video} muted playsInline aria-label="Kamera zum Scannen des QR-Codes" style={{ width: '100%', borderRadius: 8, background: '#000' }} />;
}

/** Neues Gerät: QR-Code zeigen, auf die Bestätigung warten, dann entsperren und anmelden. `onDone` nach Erfolg. */
export function PairShow({ onDone }: { onDone: () => void }) {
  const [req, setReq] = useState<PairingRequest | null>(null);
  const [qr, setQr] = useState('');
  const [code, setCode] = useState('');
  const [left, setLeft] = useState(0);
  const [error, setError] = useState('');
  const [expired, setExpired] = useState(false);
  const [copied, setCopied] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let stop = false;
    setReq(null);
    setQr('');
    setCode('');
    setError('');
    setExpired(false);
    (async () => {
      try {
        const r = await startPairing();
        if (stop) return;
        setReq(r);
        setQr(await QRCode.toDataURL(r.link, { margin: 2, width: 232, errorCorrectionLevel: 'M' }));
        const poll = async () => {
          if (stop) return;
          const p = await pollPairing(r);
          if (stop) return;
          if (p.status === 'expired') return setExpired(true);
          if (p.status === 'scanned') setCode(p.code);
          if (p.status === 'approved') {
            await claimPairing(r);
            return onDone();
          }
          window.setTimeout(() => void poll().catch(fail), 1500);
        };
        const fail = (e: unknown) => !stop && setError(e instanceof Error ? e.message : 'Die Kopplung hat nicht geklappt.');
        void poll().catch(fail);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : 'Die Kopplung konnte nicht gestartet werden.');
      }
    })();
    return () => {
      stop = true;
    };
  }, [round, onDone]);

  useEffect(() => {
    if (!req) return;
    const t = window.setInterval(() => setLeft(Math.max(0, Math.round((req.expiresAt - Date.now()) / 1000))), 500);
    return () => window.clearInterval(t);
  }, [req]);

  return (
    <div style={{ display: 'grid', gap: 10, justifyItems: 'center', textAlign: 'center' }}>
      <p style={{ margin: 0 }}>Öffne auf einem Gerät, auf dem du angemeldet und entsperrt bist, Einstellungen → Konto → „Neues Gerät koppeln“ und scanne diesen Code – oder öffne den Link mit der Kamera-App.</p>
      {qr && !expired && <img src={qr} width={232} height={232} alt="QR-Code zum Koppeln" style={{ background: '#fff', borderRadius: 8 }} />}
      {code && !expired && (
        <p style={{ margin: 0 }}>
          Abgleichscode: <strong style={{ fontSize: '1.4em' }}>{code}</strong>
          <br />
          <span className="mb-settings-value">Er muss auf dem anderen Gerät genauso stehen. Sonst abbrechen.</span>
        </p>
      )}
      {req && !expired && <span className="mb-settings-value">{code ? 'Warte auf Bestätigung …' : 'Warte auf Scan …'} Noch {left} s gültig.</span>}
      {req && !expired && (
        <button type="button" className="b-btn" onClick={() => void navigator.clipboard.writeText(req.link).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1500)))}>
          {copied ? 'Kopiert' : 'Link kopieren'}
        </button>
      )}
      {expired && (
        <>
          <span role="alert">Der Code ist abgelaufen.</span>
          <button type="button" className="b-btn b-btn-primary" onClick={() => setRound((n) => n + 1)}>
            Neuen Code erzeugen
          </button>
        </>
      )}
      {!req && !error && <span className="mb-settings-value">Erzeuge Code …</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

/** Angemeldetes, entsperrtes Gerät: Link einfügen oder scannen, „Neues Gerät anmelden?“ mit Abgleichscode, bestätigen. */
export function PairApprove({ initialLink = '', onDone }: { initialLink?: string; onDone: () => void }) {
  const [text, setText] = useState(initialLink);
  const [scanning, setScanning] = useState(false);
  const [approval, setApproval] = useState<Approval | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function begin(raw: string) {
    const link = parsePairingLink(raw);
    if (!link) return setError('Das ist kein Kopplungs-Link.');
    setBusy(true);
    setError('');
    try {
      setApproval(await beginApproval(link));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Die Anfrage konnte nicht geladen werden.');
    }
    setBusy(false);
  }

  // Link aus der Adresse (Kamera-App öffnet /koppeln#…): gleich laden.
  useEffect(() => {
    if (initialLink) void begin(initialLink);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (done) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <p style={{ margin: 0 }}>Fertig. Das neue Gerät ist angemeldet und entsperrt.</p>
        <button type="button" className="b-btn b-btn-primary" onClick={onDone}>
          Schließen
        </button>
      </div>
    );
  }

  if (approval) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <h3 style={{ margin: 0 }}>Neues Gerät anmelden?</h3>
        <p style={{ margin: 0 }}>
          {describeAgent(approval.device.userAgent)}
          {approval.device.place ? ` · ${approval.device.place}` : ''}
        </p>
        <p style={{ margin: 0 }}>
          Abgleichscode: <strong style={{ fontSize: '1.4em' }}>{approval.code}</strong>
          <br />
          <span className="mb-settings-value">Steht derselbe Code auf dem neuen Gerät? Nur dann bestätigen – sonst könnte jemand anderes dein Konto öffnen wollen.</span>
        </p>
        <span className="mb-settings-btns">
          <button
            type="button"
            className="b-btn b-btn-primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError('');
              approval.approve().then(
                () => setDone(true),
                (e) => (setError(e instanceof Error ? e.message : 'Das Bestätigen hat nicht geklappt.'), setBusy(false)),
              );
            }}
          >
            Anmelden und entsperren
          </button>
          <button type="button" className="b-btn" onClick={onDone}>
            Abbrechen
          </button>
        </span>
        {error && <span role="alert">{error}</span>}
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <p style={{ margin: 0 }}>Das neue Gerät zeigt einen QR-Code (Anmelden → „Mit anderem Gerät anmelden“). Scanne ihn oder füge den Link ein.</p>
      {scanning && (
        <QrScanner
          onResult={(t) => (setScanning(false), setText(t), void begin(t))}
          onError={(m) => (setScanning(false), setError(m))}
        />
      )}
      <span className="mb-settings-btns" style={{ flexWrap: 'wrap' }}>
        {canScan() && (
          <button type="button" className="b-btn" onClick={() => (setError(''), setScanning((s) => !s))}>
            {scanning ? 'Scanner schließen' : 'QR-Code scannen'}
          </button>
        )}
      </span>
      <form
        style={{ display: 'grid', gap: 8 }}
        onSubmit={(e) => {
          e.preventDefault();
          void begin(text);
        }}
      >
        <input value={text} onChange={(e) => (setText(e.target.value), setError(''))} placeholder="Link einfügen (…/koppeln#r=…)" aria-label="Kopplungs-Link" autoComplete="off" />
        <button type="submit" className="b-btn b-btn-primary" disabled={busy || !text.trim()}>
          Anfrage ansehen
        </button>
      </form>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
