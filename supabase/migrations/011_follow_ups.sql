-- CRM perso : relances datées, issue commerciale et historique des échanges.
ALTER TABLE leads
  ADD COLUMN IF NOT EXISTS next_action_at DATE,
  ADD COLUMN IF NOT EXISTS next_action TEXT;

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_status_check
  CHECK (status IN ('identified', 'enriched', 'actionable', 'contacted', 'interested', 'won', 'lost', 'archived'));

CREATE INDEX IF NOT EXISTS idx_leads_next_action
  ON leads(user_id, next_action_at)
  WHERE next_action_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS lead_activities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id UUID NOT NULL DEFAULT current_account_owner_id(),
  author_id UUID DEFAULT auth.uid(),
  kind TEXT NOT NULL CHECK (kind IN ('call', 'email', 'meeting', 'note')),
  outcome TEXT CHECK (outcome IN ('no_answer', 'callback', 'interested', 'demo', 'not_interested', 'signed')),
  body TEXT
);

CREATE INDEX IF NOT EXISTS idx_lead_activities_lead
  ON lead_activities(lead_id, created_at DESC);

ALTER TABLE lead_activities ENABLE ROW LEVEL SECURITY;

-- Le lead doit appartenir au même compte que l'activité.
DROP POLICY IF EXISTS "account_access" ON lead_activities;
CREATE POLICY "account_access" ON lead_activities
  FOR ALL TO authenticated
  USING (has_account_access(user_id))
  WITH CHECK (
    has_account_access(user_id)
    AND EXISTS (SELECT 1 FROM leads WHERE leads.id = lead_id AND leads.user_id = lead_activities.user_id)
  );

REVOKE ALL ON lead_activities FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON lead_activities TO authenticated;

-- Une note et ses effets sur le lead, dans la même transaction. SECURITY INVOKER : la RLS s'applique.
-- p_status NULL garde le statut. La prochaine action est toujours remplacée, NULL l'efface.
CREATE OR REPLACE FUNCTION log_lead_activity(
  p_lead_id UUID,
  p_kind TEXT,
  p_outcome TEXT,
  p_body TEXT,
  p_status TEXT,
  p_next_action_at DATE,
  p_next_action TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  UPDATE leads
  SET status = COALESCE(p_status, status),
      next_action_at = p_next_action_at,
      next_action = CASE WHEN p_next_action_at IS NULL THEN NULL ELSE NULLIF(btrim(p_next_action), '') END
  WHERE id = p_lead_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead introuvable';
  END IF;

  INSERT INTO lead_activities (lead_id, kind, outcome, body)
  VALUES (p_lead_id, p_kind, p_outcome, NULLIF(btrim(p_body), ''));
END;
$$;

REVOKE ALL ON FUNCTION log_lead_activity(UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION log_lead_activity(UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT) TO authenticated;
