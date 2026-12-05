# Plan : performances et consommation RAM

Objectif principal : **réduire et plafonner la RAM** consommée par la génération de PDF (Node + tous les process Chrome). La latence et le débit sont des objectifs secondaires.

## Constat (v0.6.0)

À chaque appel de `generatePdfFromHtml` :

1. **Un Chrome complet est lancé puis fermé** (`puppeteer.launch` → `browser.close`) : plusieurs centaines de ms et un pic de RAM à chaque PDF.
2. **Pas de `try/finally`** : si `setContent` ou `page.pdf` échoue, `browser.close()` n'est jamais appelé et le process Chrome reste en mémoire.
3. **Aucune limite de concurrence** : N requêtes simultanées = N navigateurs (~100–200 Mo chacun), d'où des OOM.
4. **`getExecutablePath()` recalculé** : sans lock, `resolveBuildId` fait une requête HTTP vers Google à chaque PDF, plus un scan du cache disque.
5. **Navigateur lourd par défaut** : `chromium` + `headless: true` lance le Chrome complet en mode headless ; `chrome-headless-shell` est bien plus léger.
6. **PDF entier en mémoire côté Node** (`page.pdf()` renvoie tout le buffer).

Au démarrage, `install()` est appelé dans le constructeur du module sans `await` : les premières requêtes peuvent partir avant la fin de l'installation.

Bugs sur le même chemin de code :
- avec `buildId` sans lock, `getExecutablePath` résout le tag au lieu du `buildId`, puis `install()` renvoie `undefined` → `Could not install browser` ;
- avec `lock: true`, l'install du démarrage résout quand même le tag et réécrit le lock.

## Étapes

Une PR par étape, avec les chiffres du benchmark avant/après.

### Étape 0 : benchmark RAM (cette PR)

- Image Docker qui build la lib depuis les sources, l'installe comme un vrai utilisateur (tarball `npm pack`) et préinstalle le navigateur.
- Mesure de la **RAM du conteneur entier** via le cgroup v2 (`memory.current`), lue depuis l'hôte : Node et Chrome sont comptés ensemble.
- Métriques :
  - temps de démarrage et RAM au repos ;
  - pic de RAM et nombre de process avec 1, 2, 5, 10 PDF en parallèle ;
  - retour au repos après la charge (détection de fuites) ;
  - concurrence max sans OOM dans un conteneur limité ;
  - latence p50/p95 et débit en secondaire.
- Scénarios : `simple` (1 page) et `heavy` (~40 pages de tableaux), plus un mode où `page.pdf()` échoue systématiquement pour vérifier la fuite de process.
- Résultat de référence : v0.6.0 avec la config par défaut.

### Étape 1 : fuites et résolution du navigateur

- `try/finally` qui ferme toujours la page et le navigateur, et timeout de génération.
- Résolution de `executablePath` une seule fois dans `onModuleInit` (avec `await`).
- Correction des bugs `buildId` et lock.

### Étape 2 : concurrence et cycle de vie du navigateur

- File d'attente avec `maxConcurrency` configurable : principal levier pour plafonner la RAM (pic ≈ base + N × coût d'une page).
- Trois modes comparés au benchmark :
  - `per-request` (actuel) : RAM au repos minimale, lent ;
  - `persistent` : rapide, mais Chrome reste en mémoire ;
  - `persistent` + fermeture après X secondes d'inactivité : candidat pour le défaut.
- En mode persistant : un contexte isolé (`createBrowserContext`) par PDF, recyclage du navigateur après N PDF ou au-dessus d'un seuil de RAM, relance si crash.

### Étape 3 : flags Chrome orientés RAM

Chaque flag validé au benchmark :
- `--disable-dev-shm-usage` (déjà présent), `--disable-gpu` au lieu de `--use-gl=swiftshader` ;
- `--renderer-process-limit`, `--disable-features=site-per-process`, `--js-flags=--max-old-space-size=…` ;
- à tester avec prudence : `--single-process`, `--no-zygote` ;
- nettoyage des flags faux ou inutiles (`--disabled-setupid-sandbox`).

### Étape 4 : navigateurs et versions

Comparer `chromium`, `chrome` et `chrome-headless-shell` (`headless: true` / `'shell'`) sur 2 ou 3 versions, puis choisir le défaut selon la RAM au repos et le pic.

### Étape 5 : côté Node

API en flux (`page.createPDFStream()`) qui renvoie un `Readable`, pour ne pas garder les gros PDF entiers en mémoire.

## Lancer le benchmark

Voir [`README.md`](./README.md).
