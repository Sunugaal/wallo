# wallo
Plateforme de signalement des urgences inondations — **citoyens** (mobile, hors-ligne) + **autorités** (centre de suivi).

> Pourquoi, pour qui, décisions et feuille de route : [`docs/PRD.md`](docs/PRD.md)

## En bref
| | Citoyen `/` | Autorités `/admin` |
|---|---|---|
| Appareil | Android d'entrée de gamme, 2G/3G | Téléphone ou PC |
| Fonctions | Signaler (type, gravité, GPS ou repère, photo), suivre avec un code | Liste priorisée, carte, statuts, notes, historique, export CSV |
| Réseau | Fonctionne hors-ligne : envoi auto au retour du réseau | Actualisation auto toutes les 30 s |

## Démarrer
Prérequis : **Node.js ≥ 22.13**. Aucune dépendance à installer.

```bash
npm run user:create -- admin "Centre opérationnel" admin
```
```bash
npm run seed
```
```bash
npm start
```
- Citoyens : http://localhost:3000/
- Autorités : http://localhost:3000/admin/

`user:create` affiche un mot de passe généré (ou utilise `WALLO_PASSWORD`). Rôles : `agent` ou `admin`. `seed` ajoute des signalements de démonstration (facultatif).

Tests :
```bash
npm test
```

## Architecture
```
server.js                 démarrage HTTP
src/app.js                routes API + validation
src/db.js                 schéma SQLite (users, reports, events)
src/auth.js               mots de passe scrypt, sessions signées HMAC
src/http.js               JSON, limitation de débit, fichiers statiques gzip
public/shared/constants.js  types, gravités, statuts, n° d'urgence (partagé front/back)
public/                   PWA citoyenne (index.html, app.js, sw.js)
public/admin/             tableau de bord autorités
data/                     base + photos (créé au démarrage, non versionné)
```

### API
| Méthode | Route | Accès |
|---|---|---|
| POST | `/api/reports` | public (10 / 10 min / IP) |
| GET | `/api/reports/track/:code` | public (statut + notes publiques, jamais le téléphone) |
| POST | `/api/auth/login` · `/api/auth/logout` · GET `/api/auth/me` | — |
| GET | `/api/admin/reports?status=ouverts&severity=&type=&q=` | agent |
| GET | `/api/admin/reports/:id` · `/api/admin/stats` · `/api/admin/export.csv` · `/api/admin/photos/:f` | agent |
| POST | `/api/admin/reports/:id/events` `{status?, note?, is_public?}` | agent |

## Adapter au contexte local
Tout est dans `public/shared/constants.js` : catégories, gravités, statuts, **numéros d'urgence**. Le centre par défaut de la carte (Dakar) est dans `public/admin/admin.js` (`DEFAULT_CENTER`).

## Mise en production (pilote)
- Un petit VPS suffit. Mettre Caddy ou nginx devant pour le **HTTPS** (obligatoire pour le GPS et le mode hors-ligne) et lancer avec `TRUST_PROXY=1`.
- Sauvegarder le dossier `data/` chaque jour.
- Lancer avec un gestionnaire de processus (systemd, pm2).

## Licence
MIT. Leaflet (BSD-2) est embarqué dans `public/vendor/leaflet/`.
