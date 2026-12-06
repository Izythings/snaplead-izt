-- Import en lot depuis l'annuaire des entreprises (DEV-30).
-- `source_matching` est un TEXT libre : la valeur 'directory_import' n'exige aucune contrainte.
-- Le dédoublonnage par SIREN fait un lookup (user_id, siren) à chaque page importée : on l'indexe.
CREATE INDEX IF NOT EXISTS idx_leads_user_siren
  ON leads(user_id, siren)
  WHERE siren IS NOT NULL;
