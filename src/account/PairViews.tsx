import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { describeAgent } from './AccountSettings';
import { claimPairing, beginApproval, parsePairingLink, pollPairing, startPairing, type Approval, type PairingRequest } from './pairing';
import { approveOffer, claimJoined, dropOffer, ensureOffer, joinOnce, offerState, parseOfferLink, pollJoined, rejectOffer, PROTOCOL_FAILED, type Joined, type Offer, type OfferState } from './unlock';
import { connectUserChannel } from './userChannel';

/** Der sechsstellige Abgleichscode (`123 456`), groß und gut lesbar. */
export function CheckCode({ code }: { code: string }) {
  return (
    <strong aria-label={`Abgleichscode ${code.replace(' ', ', ')}`} style={{ fontSize: '1.7em', letterSpacing: '0.08em', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
      {code}
    </strong>
  );
}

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
      <p style={{ margin: 0 }}>Öffne auf einem Gerät, auf dem du angemeldet und entsperrt bist, Einstellungen → Konto → „Neues Gerät freigeben“ und scanne diesen Code – oder öffne den Link mit der Kamera-App.</p>
      {qr && !expired && <img src={qr} width={232} height={232} alt="QR-Code zum Koppeln" style={{ background: '#fff', borderRadius: 8 }} />}
      {code && !expired && (
        <p style={{ margin: 0 }}>
          Abgleichscode: <CheckCode code={code} />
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
          Abgleichscode: <CheckCode code={approval.code} />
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

/** Sekunden bis `expiresAt`, jede halbe Sekunde aktualisiert. */
function useSecondsLeft(expiresAt: number | undefined): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.round((expiresAt - Date.now()) / 1000)));
    tick();
    const t = window.setInterval(tick, 500);
    return () => window.clearInterval(t);
  }, [expiresAt]);
  return left;
}

/**
 * Entsperrtes Gerät: QR-Code zeigen, den das neue Gerät (Kamera-App oder Link) öffnet. Tritt es bei, erfährt dieses Gerät das sofort
 * über den Nutzer-Kanal (zusätzlich alle 3 s nachgefragt). Beide Bildschirme zeigen denselben sechsstelligen Code; hier bestätigt man.
 */
export function OfferShow({ onDone }: { onDone: () => void }) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [qr, setQr] = useState('');
  const [state, setState] = useState<OfferState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<'open' | 'approved' | 'rejected' | 'forged'>('open');
  const [copied, setCopied] = useState(false);
  const [round, setRound] = useState(0);
  const left = useSecondsLeft(offer?.expiresAt);
  const expired = !!offer && left === 0 && phase === 'open' && !state?.joined;

  useEffect(() => {
    let stop = false;
    let refresh: () => void = () => {};
    let forgedHandled = false;
    setOffer(null);
    setQr('');
    setState(null);
    setError('');
    setPhase('open');
    const timer = window.setInterval(() => refresh(), 3000);
    let off: (() => void) | undefined;
    (async () => {
      try {
        const o = await ensureOffer();
        if (stop) return;
        setOffer(o);
        setQr(await QRCode.toDataURL(o.link, { margin: 2, width: 232, errorCorrectionLevel: 'M' }));
        refresh = () => {
          offerState(o).then(
            (st) => {
              if (stop) return;
              setState(st);
              if (st.status === 'claimed') setPhase('approved');
              if (st.status === 'rejected') setPhase('rejected');
              if (st.forged) {
                if (!forgedHandled) {
                  forgedHandled = true;
                  dropOffer();
                  void rejectOffer(o).catch(() => undefined);
                }
                // Der Nachweis stimmt nicht: jemand hat einen Schlüssel untergeschoben. Angebot beenden, nichts anzeigen.
                setPhase('forged');
              }
            },
            () => undefined,
          );
        };
        off = connectUserChannel((n) => n.id === o.id && refresh(), refresh);
      } catch (e) {
        if (!stop) setError(e instanceof Error ? e.message : 'Der QR-Code konnte nicht erzeugt werden.');
      }
    })();
    return () => {
      stop = true;
      window.clearInterval(timer);
      off?.();
    };
  }, [round]);

  if (phase === 'approved') {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <p style={{ margin: 0 }}>Bestätigt. Das neue Gerät wird jetzt angemeldet und entsperrt.</p>
        <button type="button" className="b-btn b-btn-primary" onClick={onDone}>
          Schließen
        </button>
      </div>
    );
  }

  const joined = state?.joined;
  if (offer && joined && state?.status === 'pending' && !expired) {
    return (
      <div style={{ display: 'grid', gap: 10 }}>
        <h3 style={{ margin: 0 }}>Neues Gerät anmelden?</h3>
        <p style={{ margin: 0 }}>
          {describeAgent(joined.userAgent)}
          {joined.place ? ` · ${joined.place}` : ''}
        </p>
        <p style={{ margin: 0 }}>
          Abgleichscode: <CheckCode code={joined.code} />
          <br />
          <span className="mb-settings-value">Steht derselbe Code auf dem neuen Gerät? Nur dann bestätigen – sonst könnte jemand anderes dein Konto öffnen wollen. Noch {left} s gültig.</span>
        </p>
        <span className="mb-settings-btns">
          <button
            type="button"
            className="b-btn b-btn-primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError('');
              approveOffer(offer, joined).then(
                () => (dropOffer(), setPhase('approved'), setBusy(false)),
                (e) => (setError(e instanceof Error ? e.message : 'Das Bestätigen hat nicht geklappt.'), setBusy(false)),
              );
            }}
          >
            Anmelden und entsperren
          </button>
          <button
            type="button"
            className="b-btn"
            disabled={busy}
            onClick={() => void rejectOffer(offer).then(() => (dropOffer(), setRound((n) => n + 1)), (e) => setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.'))}
          >
            Ablehnen
          </button>
        </span>
        {error && <span role="alert">{error}</span>}
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 10, justifyItems: 'center', textAlign: 'center' }}>
      <p style={{ margin: 0 }}>Öffne auf dem neuen Gerät die Kamera-App und scanne diesen Code. Das neue Gerät muss nicht angemeldet sein.</p>
      {qr && !expired && phase === 'open' && <img src={qr} width={232} height={232} alt="QR-Code zum Hinzufügen eines Geräts" style={{ background: '#fff', borderRadius: 8 }} />}
      {offer && !expired && phase === 'open' && <span className="mb-settings-value">Warte auf das neue Gerät … Noch {left} s gültig.</span>}
      {offer && !expired && phase === 'open' && (
        <button type="button" className="b-btn" onClick={() => void navigator.clipboard.writeText(offer.link).then(() => (setCopied(true), window.setTimeout(() => setCopied(false), 1500)))}>
          {copied ? 'Kopiert' : 'Link kopieren'}
        </button>
      )}
      {phase === 'rejected' && <span role="alert">Das Angebot wurde abgelehnt.</span>}
      {phase === 'forged' && <span role="alert">{PROTOCOL_FAILED}</span>}
      {(expired || phase === 'rejected' || phase === 'forged') && (
        <>
          {expired && <span role="alert">Der Code ist abgelaufen.</span>}
          <button type="button" className="b-btn b-btn-primary" onClick={() => (dropOffer(), setRound((n) => n + 1))}>
            Neuen Code erzeugen
          </button>
        </>
      )}
      {!offer && !error && <span className="mb-settings-value">Erzeuge Code …</span>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}

/** „Neues Gerät hinzufügen“ auf einem entsperrten Gerät: QR-Code hier (Standard) oder Code auf dem neuen Gerät. */
export function AddDevice({ onDone }: { onDone: () => void }) {
  const [reverse, setReverse] = useState(false);
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {reverse ? <PairApprove onDone={onDone} /> : <OfferShow onDone={onDone} />}
      <button type="button" className="b-btn" onClick={() => setReverse((r) => !r)}>
        {reverse ? 'Stattdessen QR-Code auf diesem Gerät zeigen' : 'Code auf dem neuen Gerät anzeigen'}
      </button>
    </div>
  );
}

/**
 * Neues Gerät ohne Kamera-App-Link (Desktop-App: dort öffnet ein gescannter Link den Browser, nicht die App):
 * den Link des QR-Codes vom anderen Gerät einfügen und genauso beitreten.
 */
export function OfferPaste({ onDone }: { onDone: () => void }) {
  const [text, setText] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [error, setError] = useState('');
  if (link) return <OfferJoin hash={link} onDone={onDone} />;
  return (
    <form
      style={{ display: 'grid', gap: 6 }}
      onSubmit={(e) => {
        e.preventDefault();
        if (parseOfferLink(text)) setLink(text);
        else setError('Das ist kein Link aus dem QR-Code des anderen Geräts (…/koppeln#o=…).');
      }}
    >
      <span className="mb-settings-value">Kein Scan möglich? Auf dem anderen Gerät „Link kopieren“ wählen und hier einfügen:</span>
      <span className="mb-settings-btns">
        <input style={{ flex: 1, minWidth: 0 }} value={text} onChange={(e) => (setText(e.target.value), setError(''))} placeholder="Link einfügen (…/koppeln#o=…)" aria-label="Link aus dem QR-Code" autoComplete="off" />
        <button type="submit" className="b-btn" disabled={!text.trim()}>
          Beitreten
        </button>
      </span>
      {error && <span role="alert">{error}</span>}
    </form>
  );
}

/** Neues Gerät hat `/koppeln#o=…&pk=…` geöffnet (Kamera-App): beitreten, Code zeigen, auf die Bestätigung warten, entsperren. Keine Anmeldung nötig. */
export function OfferJoin({ hash, onDone }: { hash: string; onDone: () => void }) {
  const [joined, setJoined] = useState<Joined | null>(null);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<'wait' | 'rejected' | 'expired'>('wait');
  const left = useSecondsLeft(joined?.expiresAt);

  useEffect(() => {
    let stop = false;
    const link = parseOfferLink(hash);
    if (!link) return setError('Das ist kein gültiger Link. Scanne den QR-Code auf deinem anderen Gerät noch einmal.');
    joinOnce(link).then(
      (j) => {
        if (stop) return;
        setJoined(j);
        const tick = async () => {
          if (stop) return;
          try {
            const p = await pollJoined(j);
            if (stop) return;
            if (p.status === 'approved') {
              await claimJoined(j);
              return onDone();
            }
            if (p.status === 'rejected' || p.status === 'expired') return setPhase(p.status);
            window.setTimeout(() => void tick(), 1500);
          } catch (e) {
            if (!stop) setError(e instanceof Error ? e.message : 'Das hat nicht geklappt.');
          }
        };
        void tick();
      },
      (e) => !stop && setError(e instanceof Error ? e.message : 'Der Beitritt hat nicht geklappt.'),
    );
    return () => {
      stop = true;
    };
  }, [hash, onDone]);

  if (error) return <span role="alert">{error}</span>;
  if (phase === 'rejected') return <span role="alert">Dein anderes Gerät hat die Anfrage abgelehnt.</span>;
  if (phase === 'expired' || (joined && left === 0)) return <span role="alert">Der Code ist abgelaufen. Scanne auf dem anderen Gerät einen neuen.</span>;
  if (!joined) return <span className="mb-settings-value">Verbinde …</span>;
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <p style={{ margin: 0 }}>
        Bestätige jetzt auf deinem anderen Gerät, dass dieser Code dort genauso steht:
      </p>
      <p style={{ margin: 0, textAlign: 'center' }}>
        <CheckCode code={joined.code} />
      </p>
      <span className="mb-settings-value">Warte auf Bestätigung … Noch {left} s gültig. Steht dort ein anderer Code, brich ab und schließe diese Seite.</span>
    </div>
  );
}
