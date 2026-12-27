-- Découverte et vérification d'email pro (DEV-31).
-- email_source / email_source_url : traçabilité RGPD (d'où vient l'adresse).
-- email_status : résultat de la vérification syntaxe + MX.
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS email_source TEXT,
  ADD COLUMN IF NOT EXISTS email_source_url TEXT,
  ADD COLUMN IF NOT EXISTS email_status TEXT NOT NULL DEFAULT 'unchecked',
  ADD COLUMN IF NOT EXISTS email_checked_at TIMESTAMPTZ;

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_email_source_check;
ALTER TABLE leads ADD CONSTRAINT leads_email_source_check
  CHECK (email_source IS NULL OR email_source IN ('capture', 'import', 'website', 'manual'));

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_email_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_email_status_check
  CHECK (email_status IN ('unchecked', 'valid', 'invalid_syntax', 'no_mx', 'not_found'));

-- Backfill : les emails existants viennent de la capture photo ou d'un import (CSV / annuaire).
UPDATE leads
SET email_source = CASE WHEN is_from_photo = TRUE THEN 'capture' ELSE 'import' END
WHERE email IS NOT NULL
  AND btrim(email) <> ''
  AND email_source IS NULL;

CREATE INDEX IF NOT EXISTS idx_leads_email_status ON leads(email_status);
