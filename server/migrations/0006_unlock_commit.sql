-- Abgleichscode ohne Durchprobieren durch einen bösartigen Server:
--  - Anfrage (`request`): Commit-Reveal wie beim numerischen Vergleich von Bluetooth. Das beantwortende Gerät legt zuerst eine Verpflichtung
--    H(Schlüssel A, Schlüssel N, Zufallswert A) ab (`approver_commit`); erst danach nennt das anfragende Gerät seinen Zufallswert
--    (`device_nonce`), dann deckt das beantwortende Gerät seinen auf (`approver_nonce`). Der Code entsteht aus allen vier Werten.
--  - Angebot (`offer`): Das neue Gerät beweist mit HMAC(Geheimnis aus dem QR-Code, Einmal-Schlüssel) (`join_mac`), dass es den QR-Code gesehen hat;
--    der Server kennt das Geheimnis nicht und kann keinen Schlüssel unterschieben.
ALTER TABLE device_grant ADD COLUMN approver_commit TEXT;
ALTER TABLE device_grant ADD COLUMN device_nonce TEXT;
ALTER TABLE device_grant ADD COLUMN approver_nonce TEXT;
ALTER TABLE device_grant ADD COLUMN join_mac TEXT;
