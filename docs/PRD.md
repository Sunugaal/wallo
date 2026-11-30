# Wallo — PRD v0.1 (MVP)

## 1. Pourquoi
Pendant l'hivernage, les autorités apprennent les inondations **tard et en vrac** : appels saturés au 18, messages WhatsApp éparpillés, aucune vue d'ensemble. Les citoyens, eux, ne savent pas si leur alerte a été reçue.

**Objectif MVP** : une alerte d'un citoyen arrive sur l'écran d'un agent en moins d'une minute, avec un lieu exploitable et une priorité claire, et le citoyen peut voir qu'elle est prise en charge.

## 2. Pour qui
| Utilisateur | Contexte | Besoin principal |
|---|---|---|
| Citoyen sinistré | Android d'entrée de gamme, 2G/3G instable, forfait limité, parfois peu à l'aise à l'écrit | Signaler en moins de 60 s, même sans réseau |
| Agent (pompiers, mairie, protection civile) | Téléphone ou PC, en salle de crise ou sur le terrain | Savoir **où aller d'abord** |
| Coordinateur | PC | Vue d'ensemble, chiffres, export pour les rapports |

## 3. Périmètre MVP (livré)
**Citoyen** (`/`)
- Formulaire en 4 étapes, gros boutons à icônes : type → gravité → lieu → détails facultatifs.
- Lieu = GPS **ou** repère en texte libre (les adresses formelles n'existent pas toujours).
- Photo facultative, compressée sur le téléphone (~100 Ko au lieu de 3-5 Mo).
- **Hors-ligne d'abord** : le signalement est enregistré sur le téléphone puis envoyé automatiquement au retour du réseau. L'app s'ouvre même sans réseau (service worker).
- Code de suivi (`W-7KQ3MX`) + page de suivi avec les messages publics des autorités.
- Numéros d'urgence (18/17/1515) toujours visibles, en `tel:` cliquables.

**Autorités** (`/admin`)
- Liste triée par priorité : ouverts d'abord, puis gravité, puis ancienneté.
- Carte des signalements (couleur = gravité, gris = clôturé).
- Indicateurs : vies en danger, nouveaux, ouverts, personnes touchées, résolus.
- Fiche détaillée : appel en un clic, lien GPS, photo, changement de statut, notes internes ou publiques.
- Journal d'audit complet (qui a fait quoi, quand).
- Export CSV (compatible Excel FR), actualisation automatique toutes les 30 s.

## 4. Décisions & compromis
| Décision | Pourquoi | Ce qu'on accepte |
|---|---|---|
| **Zéro dépendance** (Node 22 + SQLite intégré) | Déployable sur un VPS à 5 $/mois ou un PC de mairie ; rien à maintenir côté paquets | Pas d'ORM ni de framework ; le code HTTP est fait main (≈300 lignes) |
| **SQLite** | Un seul fichier, sauvegarde = copie de fichier | Une seule instance serveur. Passer à PostgreSQL si plusieurs régions/serveurs (requêtes SQL simples, migration facile) |
| **PWA plutôt qu'app native** | Pas de Play Store, pas de mise à jour à forcer, ~30 Ko compressés | Pas de notifications push au citoyen dans ce MVP |
| **Pas de compte citoyen** | Chaque friction coûte des signalements en situation de panique | Risque de faux signalements → limitation par IP + statut « Clôturé (doublon / non fondé) » |
| **Idempotence par `client_id`** | Les renvois hors-ligne ne créent pas de doublon | — |
| **Téléphone jamais public** | Protection des sinistrés | Le suivi citoyen passe par le code |
| **Carte uniquement côté autorités** | Une carte coûte des Mo au citoyen | Le citoyen ne voit pas les autres alertes |
| **Leaflet embarqué** (pas de CDN) | Les autorités ne dépendent pas d'un CDN externe | Le fond de carte OSM, lui, nécessite internet |

## 5. Risques & parades
| Risque | Parade MVP | Plus tard |
|---|---|---|
| Pas de smartphone / pas de data | Numéros d'urgence affichés | **Canal SMS/USSD** (phase 2) |
| Faible littératie | Icônes, peu de texte, 2 champs obligatoires | Wolof + pictogrammes, saisie vocale |
| Pic de trafic pendant l'orage | Pages statiques gzip, SQLite WAL, cache ETag | Reverse proxy + cache, montée en gamme du VPS |
| Abus / spam | 10 signalements / 10 min / IP, validation stricte des photos | Vérification par OTP SMS si abus réels |
| Perte de données | — | Sauvegarde quotidienne de `data/` (cron + copie distante) |

## 6. Feuille de route (par phases, sans durée imposée)
**Phase 1 — Pilote (MVP actuel)** : une commune, un centre de suivi. Mesurer : délai signalement → prise en charge, part des signalements avec GPS, taux d'envoi hors-ligne.

**Phase 2 — Accessibilité** (dépend des retours pilote)
1. Passerelle SMS entrante (Twilio / Africa's Talking / opérateur local) → même endpoint, `source='sms'`.
2. Traduction Wolof (structure i18n à ajouter dans `constants.js`).
3. SMS sortant au citoyen quand le statut change.

**Phase 3 — Coordination**
1. Rôles & zones (un agent ne voit que sa commune), affectation à une équipe.
2. Regroupement automatique des doublons proches (distance + temps).
3. Alertes sonores / SMS aux agents pour les cas « vie en danger ».

**Phase 4 — Prévention** : carte historique des zones récurrentes, export pour l'ONAS / les urbanistes, intégration des alertes météo.

## 7. Questions ouvertes
- Quelle institution héberge et opère la plateforme (mairie, protection civile, ONG) ? Cela conditionne l'hébergement et les comptes.
- Quels numéros d'urgence locaux exacts afficher par commune ?
- Faut-il un canal SMS dès le pilote ? (si oui, choisir l'agrégateur tôt : délais de contractualisation.)
