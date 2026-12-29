# Scovi dans GitHub Actions

`Scovi CI` exécute l’installation npm, le build et les tests unitaires et Playwright sur les PR, sur `main` et à la demande. Playwright démarre son serveur Vite de test.

Après merge, ouvrir **Actions → Scovi Supabase operations → Run workflow** sur `main`. Les opérations ciblent le projet SnapLead `nldbxalrganeagpoyzgt`.

| Commande locale | Opération |
| --- | --- |
| `supabase db push --dry-run` | `migration-plan` |
| `supabase db push` | `migrate` avec la liste exacte annoncée par le plan, dans le même ordre |
| `supabase functions deploy` avec les neuf fonctions habituelles | `deploy-edge-functions` |
| `supabase functions deploy autopilot --no-verify-jwt` | `deploy-autopilot` |
| `supabase secrets set` | `sync-edge-secrets` ou saisie directe dans l'interface Supabase |

Dans **Settings → Environments → supabase-production**, limiter les branches de déploiement à `main`. Ajouter `SUPABASE_ACCESS_TOKEN`. Ajouter le mot de passe de la base SnapLead dans `SUPABASE_DB_PASSWORD` si la CLI ne peut pas obtenir un rôle de connexion temporaire avec le token. Si l’environnement propose des approbateurs, les configurer avant d’autoriser Hermes à déclencher des opérations de production.

`sync-edge-secrets` est facultatif. Pour synchroniser un secret, ajouter sa valeur à l’environnement GitHub avant de lancer l’opération. Seuls les secrets renseignés sont synchronisés. Les noms acceptés sont `ANTHROPIC_API_KEY`, `PAPPERS_API_KEY`, `INSEE_API_KEY`, `INSEE_CONSUMER_KEY`, `INSEE_CONSUMER_SECRET`, `CAMPAIGN_CALLBACK_SECRET`, `AUTOPILOT_SECRET` et `GOOGLE_PLACES_API_KEY`.

L’autopilote conserve son déclenchement dans n8n. Déployer la fonction ne déclenche pas l’envoi d’une campagne.
