-- Pilote automatique : prospection sans intervention. Scovi décide, n8n poste et relève les réponses.
CREATE TABLE IF NOT EXISTS autopilot_settings (
  user_id UUID PRIMARY KEY DEFAULT current_account_owner_id(),
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  naf TEXT[] NOT NULL DEFAULT ARRAY['43.22B', '43.22A', '43.21A'],
  departements TEXT[] NOT NULL DEFAULT ARRAY['75', '77', '78', '91', '92', '93', '94', '95'],
  daily_new INTEGER NOT NULL DEFAULT 10 CHECK (daily_new BETWEEN 1 AND 30),
  paused_reason TEXT,
  locked_until TIMESTAMPTZ NOT NULL DEFAULT 'epoch',
  last_inbound_check_at TIMESTAMPTZ,
  last_digest_at TIMESTAMPTZ,
  last_tick_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO autopilot_settings (user_id)
SELECT DISTINCT account_owner_id FROM account_members
ON CONFLICT (user_id) DO NOTHING;

-- NULL : jamais traité. skipped : hors cible ou autre contact choisi dans l'entreprise. no_email : à appeler.
-- active : séquence en cours. hold : réponse en cours de lecture. done : terminé.
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS autopilot_state TEXT CHECK (autopilot_state IN ('skipped', 'no_email', 'active', 'hold', 'done')),
  ADD COLUMN IF NOT EXISTS autopilot_next_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS pitch_generated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS call_recommended_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_leads_autopilot ON leads(user_id, autopilot_state, autopilot_next_at);

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_email_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_email_status_check
  CHECK (email_status IN ('unchecked', 'valid', 'invalid_syntax', 'no_mx', 'not_found', 'bounced'));

-- UNIQUE (lead_id, step) : un même message ne peut pas partir deux fois.
CREATE TABLE IF NOT EXISTS outreach_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id UUID NOT NULL,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  step INTEGER NOT NULL CHECK (step BETWEEN 1 AND 3),
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sending', 'sent', 'failed', 'cancelled')),
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  gmail_message_id TEXT,
  gmail_thread_id TEXT,
  rfc_message_id TEXT,
  error TEXT,
  UNIQUE (lead_id, step)
);
CREATE INDEX IF NOT EXISTS idx_outreach_messages_thread ON outreach_messages(gmail_thread_id);
CREATE INDEX IF NOT EXISTS idx_outreach_messages_sent ON outreach_messages(user_id, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_messages_to ON outreach_messages(user_id, to_email);

CREATE TABLE IF NOT EXISTS outreach_replies (
  gmail_message_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id UUID NOT NULL,
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('interested', 'question', 'not_interested', 'unsubscribe', 'auto_reply', 'bounce', 'unknown')),
  summary TEXT,
  body TEXT
);
CREATE INDEX IF NOT EXISTS idx_outreach_replies_user ON outreach_replies(user_id, created_at DESC);

-- Oppositions : survit à la suppression du lead.
CREATE TABLE IF NOT EXISTS outreach_suppressions (
  user_id UUID NOT NULL,
  email TEXT NOT NULL CHECK (email = lower(btrim(email))),
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, email)
);

ALTER TABLE autopilot_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_suppressions ENABLE ROW LEVEL SECURITY;

-- L'interface lit tout et ne règle que l'interrupteur et la cible. Le reste s'écrit avec la clé de service.
DROP POLICY IF EXISTS "account_read" ON autopilot_settings;
DROP POLICY IF EXISTS "account_update" ON autopilot_settings;
DROP POLICY IF EXISTS "account_read" ON outreach_messages;
DROP POLICY IF EXISTS "account_read" ON outreach_replies;
DROP POLICY IF EXISTS "account_read" ON outreach_suppressions;
CREATE POLICY "account_read" ON autopilot_settings FOR SELECT TO authenticated USING (has_account_access(user_id));
CREATE POLICY "account_update" ON autopilot_settings FOR UPDATE TO authenticated USING (has_account_access(user_id)) WITH CHECK (has_account_access(user_id));
CREATE POLICY "account_read" ON outreach_messages FOR SELECT TO authenticated USING (has_account_access(user_id));
CREATE POLICY "account_read" ON outreach_replies FOR SELECT TO authenticated USING (has_account_access(user_id));
CREATE POLICY "account_read" ON outreach_suppressions FOR SELECT TO authenticated USING (has_account_access(user_id));

REVOKE ALL ON autopilot_settings, outreach_messages, outreach_replies, outreach_suppressions FROM anon, authenticated;
GRANT SELECT ON autopilot_settings, outreach_messages, outreach_replies, outreach_suppressions TO authenticated;
GRANT UPDATE (enabled, naf, departements, daily_new, paused_reason) ON autopilot_settings TO authenticated;
GRANT ALL ON autopilot_settings, outreach_messages, outreach_replies, outreach_suppressions TO service_role;
