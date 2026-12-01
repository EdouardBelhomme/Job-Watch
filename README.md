# job-watch

Agent personnel de veille d'offres d'emploi. Chaque jour, il collecte des offres de développeur à Bordeaux et à Stockholm, écarte celles qui ne correspondent pas au profil, les fait noter et résumer par une IA, puis envoie un mail récapitulatif.

Il fonctionne avec des services gratuits, sans carte bancaire, et sans scraping de LinkedIn, Indeed, Welcome to the Jungle, HelloWork, APEC ou francetravail.fr.

## Fonctionnement

```
collecte → dédoublonnage → retrait du déjà envoyé → score par mots-clés → IA → mail → seen.json
```

1. **Collecte** : chaque source est isolée. Une source en panne est signalée dans le mail et ne bloque pas les autres.
2. **Dédoublonnage** : par identifiant, par lien d'annonce et par empreinte entreprise + intitulé + ville.
3. **Score par mots-clés** : une offre doit citer la stack recherchée ou avoir un intitulé de développeur. Les stages, alternances et postes non techniques sont écartés.
4. **IA** : note de 0 à 10, niveau demandé, langue exigée, mode de travail et résumé. Les annonces de Stockholm sont résumées en anglais, avec l'intitulé traduit ; celles de Bordeaux, en français.
5. **Mail** : trois blocs (« À voir en premier », « À regarder », « Limite »), Bordeaux puis Stockholm. Chaque offre affiche son score de base et sa note IA.
6. **Historique** : une offre envoyée, ou écartée par l'IA, n'est plus proposée pendant 90 jours.

L'IA n'est jamais bloquante. Si aucun modèle ne répond, l'offre part avec son score par mots-clés, la mention « Score IA : non noté » et un extrait de l'annonce dans sa langue d'origine.

## Sources

| Source | Zone | État |
|---|---|---|
| JobTech JobSearch (Platsbanken) | Stockholm | active, sans clé |
| JobTech JobAd Links | Stockholm | active, sans clé, hors annonces Platsbanken |
| Sites carrières : Greenhouse, Lever, Ashby, SmartRecruiters, Teamtailor | Bordeaux et Stockholm | active, sans clé, liste dans `config/companies.ts` |
| France Travail | Bordeaux | désactivée, accès à l'API en attente |
| Alertes mail lues en IMAP | Bordeaux | prévue, pas encore écrite |

Bordeaux est aujourd'hui peu couvert : peu d'employeurs locaux utilisent les sites carrières interrogés.

## Installation

Prérequis : Node.js 22 ou plus.

```sh
npm install
cp .env.example .env
```

Renseigner ensuite `.env`, qui n'est jamais commité :

| Variable | Rôle | Obligatoire |
|---|---|---|
| `GMAIL_USER` | compte Gmail expéditeur | pour envoyer |
| `GMAIL_APP_PASSWORD` | mot de passe d'application Gmail (validation en deux étapes requise) | pour envoyer |
| `MAIL_TO` | destinataire, une seule adresse | pour envoyer |
| `GEMINI_API_KEY` | clé Google AI Studio, niveau gratuit | non |
| `FRANCE_TRAVAIL_CLIENT_ID`, `FRANCE_TRAVAIL_CLIENT_SECRET` | inutilisées tant que la source est désactivée | non |

## Utilisation

| Commande | Effet |
|---|---|
| `npm run dev -- --dry-run` | écrit le mail dans `out/mail.html` et les offres dans `out/offres.json` ; n'envoie rien |
| `npm run dev -- --send-test` | envoie le mail avec l'objet préfixé `[TEST]`, sans modifier l'historique |
| `npm run dev` | **envoie réellement le mail** et met à jour `data/seen.json` |
| `npm test` | lance les tests, sans appel réseau |
| `npm run typecheck` | vérifie les types |

Options, à ajouter après `--` :

- `--lookback-days=N` : remonte N jours, de 1 à 365 (3 par défaut). Les sources ne renvoient que les annonces encore ouvertes.
- `--ignore-seen` : traite aussi les offres déjà envoyées. Sans `--dry-run` ni `--send-test`, elles sont renvoyées pour de bon.

Les trois premières commandes appellent l'IA si la clé est présente, y compris `--dry-run`, et consomment donc le quota du jour.

Aucun mail ne part s'il n'y a pas de nouvelle offre et qu'aucune source n'est en erreur. Un envoi en échec termine l'exécution en erreur et laisse l'historique intact.

## Exécution quotidienne

Le workflow [`.github/workflows/daily.yml`](.github/workflows/daily.yml) lance les tests, puis la veille, puis commite `data/seen.json` si le mail est parti. Il faut créer les secrets `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `MAIL_TO` et `GEMINI_API_KEY` dans le dépôt (Settings → Secrets and variables → Actions).

Il est planifié à 06:55 UTC, mais GitHub peut retarder les tâches planifiées : en novembre 2026, les mails arrivaient plutôt entre 15 h et 20 h. Pour une heure fiable, un service externe peut lancer le workflow par l'API (`workflow_dispatch`).

Le workflow modifiant `data/seen.json` sur GitHub, faire un `git pull` avant de lancer un envoi local.

## Configuration

| Fichier | Contenu |
|---|---|
| `config/search.ts` | zones, fenêtre de collecte, activation de France Travail |
| `config/companies.ts` | entreprises dont le site carrières est interrogé |
| `config/scoring.ts` | règles de mots-clés, exclusions, seuils sans IA |
| `config/ai.ts` | chaîne de modèles, budgets, délais, seuils et plafonds de la note IA |
| `src/aiPrompt.ts` | profil recherché et grille de notation donnés à l'IA |

Pour ajouter une entreprise, repérer son ATS d'après l'adresse de sa page carrières, puis vérifier que l'identifiant renvoie des offres. SmartRecruiters répond avec succès, mais sans offre, pour un identifiant inconnu.

## IA

Les modèles Gemini et Gemma sont essayés dans l'ordre de `config/ai.ts`. Un modèle saturé passe son lot au suivant, et il est écarté pour l'exécution après deux refus d'affilée. Le niveau gratuit est souvent surchargé : certaines offres peuvent rester sans note.

Garde-fous appliqués dans le code :

- le texte des annonces est traité comme une donnée non fiable, et toute réponse hors schéma est ignorée ;
- le niveau n'est retenu que si la citation fournie par le modèle figure dans l'annonce ;
- la note est plafonnée à 4 si le suédois est requis, si le poste est senior ou s'il exige au moins 3 ans d'expérience ;
- une offre notée 2 ou moins n'est pas envoyée.

## Données

- `data/seen.json` ne contient que des empreintes tronquées et la date du premier envoi.
- Le texte des annonces et une description du profil, sans nom, sont envoyés à l'API Gemini.
- Les offres France Travail ne sont jamais transmises à une IA, et seule l'empreinte de leur identifiant est conservée. Des tests échouent si l'interdiction de l'IA est contournée.

## Organisation du code

```
config/        réglages
data/          historique des offres envoyées
src/sources/   une source par fichier
src/index.ts   enchaînement des étapes
src/assess.ts  étage IA ; src/gemini.ts : client de l'API
src/policy.ts  règles d'usage par source ; src/llm.ts : garde-fou IA
src/mail.ts    rendu du mail ; src/send.ts : envoi
test/          tests
```
