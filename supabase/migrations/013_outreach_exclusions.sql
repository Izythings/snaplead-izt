-- Entreprises exclues du pilote, métier cible et « appel d'abord ».

-- Une entreprise correspond si le SIREN ou le téléphone est identique, ou si le libellé se retrouve en mots entiers dans son nom.
CREATE TABLE IF NOT EXISTS outreach_exclusions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT current_account_owner_id(),
  label TEXT NOT NULL CHECK (btrim(label) <> '' AND length(label) <= 120),
  siren TEXT CHECK (siren IS NULL OR siren ~ '^[0-9]{9}$'),
  telephone TEXT CHECK (telephone IS NULL OR length(telephone) <= 30),
  reason TEXT CHECK (reason IS NULL OR length(reason) <= 300),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_outreach_exclusions_user ON outreach_exclusions(user_id);

ALTER TABLE outreach_exclusions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "account_read" ON outreach_exclusions;
DROP POLICY IF EXISTS "account_insert" ON outreach_exclusions;
DROP POLICY IF EXISTS "account_delete" ON outreach_exclusions;
CREATE POLICY "account_read" ON outreach_exclusions FOR SELECT TO authenticated USING (has_account_access(user_id));
CREATE POLICY "account_insert" ON outreach_exclusions FOR INSERT TO authenticated WITH CHECK (has_account_access(user_id));
CREATE POLICY "account_delete" ON outreach_exclusions FOR DELETE TO authenticated USING (has_account_access(user_id));

REVOKE ALL ON outreach_exclusions FROM anon, authenticated;
GRANT SELECT, DELETE ON outreach_exclusions TO authenticated;
GRANT INSERT (user_id, label, siren, telephone, reason) ON outreach_exclusions TO authenticated;
GRANT ALL ON outreach_exclusions TO service_role;

-- Départements où le premier contact est un appel. Vide : aucun.
ALTER TABLE autopilot_settings
  ADD COLUMN IF NOT EXISTS call_first_departements TEXT[] NOT NULL DEFAULT '{}';
GRANT UPDATE (call_first_departements) ON autopilot_settings TO authenticated;

-- review : à vérifier par Pablo (photo sans nom lisible, ou NAF différent du métier vu sur la photo).
-- autopilot_confirmed : fiche confirmée à la main, le pilote peut écrire malgré son NAF.
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_autopilot_state_check;
ALTER TABLE leads ADD CONSTRAINT leads_autopilot_state_check
  CHECK (autopilot_state IN ('skipped', 'no_email', 'active', 'hold', 'done', 'review'));
ALTER TABLE leads ADD COLUMN IF NOT EXISTS autopilot_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
