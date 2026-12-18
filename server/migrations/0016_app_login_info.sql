-- App-Anmeldung: grobe Herkunft der Anfrage (Gerät/Browser aus dem User-Agent, Land aus Cloudflare), damit die Bestätigungsseite
-- zeigt, woher sie kommt. Keine IP-Adresse gespeichert.
ALTER TABLE app_login ADD COLUMN request_device TEXT;
ALTER TABLE app_login ADD COLUMN request_country TEXT;
