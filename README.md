# RoyaltyLord

Jeu de gestion de royaume médiéval en **pixel art** avec une vue de dessus inspirée
des jeux de ferme classiques (Stardew Valley). Fondez votre royaume sur un continent
généré aléatoirement, nourrissez votre peuple, amassez bois, pierre et or, recrutez
des soldats et envoyez vos armées écraser les châteaux voisins.

## Jouer en ligne (GitHub Pages)

Le jeu est publié automatiquement à l'adresse :

    https://melenng33k.github.io/RoyaltyLord/

Cette version en ligne embarque un **mode solo** : le moteur de jeu complet
tourne dans le navigateur et trois royaumes rivaux sont pilotés par l'IA
(Ferbois, Hautepierre, Landes Noires). La partie est sauvegardée dans le
navigateur — fermez l'onglet, revenez, et reprenez votre trône.

Le mode **multijoueur** complet (jusqu'à 12 royaumes humains) se joue en
lançant le serveur Node.js ci-dessous ; depuis le site en ligne, dépliez
« ou multijoueur » et indiquez l'adresse du serveur (en `wss://` depuis un
site https).

```
Démarrage en une commande (aucune dépendance) :

     node server/index.js   ->   http://localhost:3000
```

## Fonctionnalités

### Gestion du royaume
- **Nourriture** : chaque habitant et chaque soldat mange chaque seconde.
  Si les réserves tombent à zéro, la famine frappe et votre peuple décroît.
- **Population** : elle grandit d'elle-même tant que vous avez de la
  nourriture en surplus et des logements disponibles.
- **Ressources** : bois, pierre et or s'accumulent grâce à vos bâtiments.
  L'or provient des impôts du château.

### Bâtiments
| Bâtiment | Effet | Coût |
| --- | --- | --- |
| Château (départ) | +0,35 or/s (impôts), +8 logements, cœur du royaume | - |
| Ferme | +1,1 nourriture/s | 25 bois |
| Bûcheron | +0,9 bois/s, production x1,6 près des arbres (x0,5 sinon) | 15 bois, 15 nourriture |
| Carrière | +0,55 pierre/s, production x1,6 près des rochers | 35 bois, 15 nourriture |
| Maison | +6 logements | 20 bois, 10 pierre |
| Caserne | permet de recruter jusqu'à 10 soldats (par caserne) | 50 bois, 25 pierre |

### Guerre
- Recrutez des soldats à la caserne (18 nourriture + 6 or chacun).
- Envoyez une armée marcher sur le royaume d'un rival : toute l'île la voit
  traverser la carte tuile par tuile.
- Bataille contre les défenseurs (avantage au défenseur), puis **sac du
  château** si plus personne ne résiste : 30 % des ressources sont pillées.
- Un château tombé à 0 point de vie détruit le royaume : son propriétaire
  peut fonder un nouveau royaume sur d'autres terres (réserves réduites).
  Chaque château renversé rapporte une **couronne**.
- Les châteaux se régénèrent lentement quand la paix revient.

### Mode solo (en ligne, sans serveur)
- Moteur de jeu embarqué identique au serveur : économie, population,
  guerre et chronique fonctionnent entièrement dans le navigateur.
- Trois royaumes rivaux pilotés par l'IA : ils construisent, recrutent
  et partent en campagne dès que leur armée est prête.
- Sauvegarde automatique de la partie dans le navigateur et reprise
  instantanée (« Reprendre mon royaume »).
- Victoire royale quand tous les châteaux rivaux sont tombés.

### Multijoueur
- Carte du monde unique de 96 x 96 tuiles (île avec océan, plages, prairies,
  forêts, terre sèche) partagée entre tous les royaumes (jusqu'à 12).
- Serveur autoritaire : 1 tick de jeu par seconde, diffusion de l'état
  2 fois par seconde en WebSocket.
- Reprise de session : fermez l'onglet, revenez, et bouton
  « Reprendre mon royaume » — votre trône vous attend (et si votre château
  est tombé pendant votre absence, la recolonisation est immédiate).
- Journal partagé (« Chronique ») : constructions, batailles, pillages,
  châteaux tombés... tout est annoncé à tous les joueurs.

### Présentation
- Tout le pixel art est **généré par code** (aucune image externe) :
  tuiles animées (eau, fleurs), arbres au vent, château à tours et
  créneaux, bannières aux couleurs de chaque royaume, villageois qui
  flânent, soldats en patrouille, armées en marche, étincelles de bataille.
- Interface façon Stardew Valley : panneaux bois, mini-carte, bulles
  d'aide, toasts d'annonces, fantôme de construction vert/rouge.

## Installation et lancement

Il suffit de Node.js 16 ou plus. **Aucune dépendance npm** : le serveur HTTP
et le protocole WebSocket sont implémentés à la main.

```bash
npm start        # ou : node server/index.js
```

Puis ouvrez [http://localhost:3000](http://localhost:3000). Chaque joueur ouvre
simplement la même page : plusieurs onglets ou plusieurs ordinateurs rejoignent
la même partie. Le port se configure avec la variable d'environnement `PORT` :

```bash
PORT=8080 npm start
```

## Déployer le serveur multijoueur

Le serveur est un simple processus Node.js sans dépendance : il fonctionne tel
quel sur Render, Railway, Fly.io, un VPS ou toute plateforme compatible Node.
Définissez la variable `PORT` si la plateforme l'exige, puis lancez `npm start`.
Exposé en https, le serveur répond aussi en `wss://` et peut être rejoint depuis
le site GitHub Pages.

Le site GitHub Pages, lui, est servi directement depuis la racine de la branche
`main` : chaque push met le jeu en ligne à jour, sans rien configurer.

## Commandes

| Action | Contrôle |
| --- | --- |
| Déplacer la caméra | ZQSD / WASD / flèches |
| Recentre sur votre château | Espace |
| Zoom | Molette |
| Construire | bouton dans la barre du bas, puis clic sur une tuile verte |
| Annuler le placement | clic droit ou Échap |
| Recruter / attaquer | panneau « Guerre » à droite |

## Architecture

```
server/
  index.js   serveur HTTP (fichiers statiques) + WebSocket + boucles de jeu
  ws.js      mini implémentation WebSocket RFC 6455 (sans dépendance)
  world.js   génération procédurale du monde (bruit, biomes, arbres, rochers)
  game.js    royaumes, économie, population, guerre, diffusion d'état
public/
  index.html      page unique (jeu + interface)
  css/style.css   thème médiéval pixel
  js/sprites.js   pixel art généré par code (tuiles, bâtiments, personnages)
  js/engine.js    moteur solo : portage navigateur de la logique serveur + IA
  js/net.js       transport réseau (WebSocket multijoueur / moteur solo)
  js/ui.js        HUD, construction, guerre, chronique
  js/game.js      moteur de rendu top-down, caméra, interactions
```

À la racine du dépôt se trouve la **version en ligne** servie par GitHub
Pages (index.html, css/, js/, .nojekyll) : copie conforme du dossier
`public/`. Le serveur Node.js sert `public/`, GitHub Pages sert la racine —
d'après le même modèle que le dépôt Parallel-Worlds.

Le serveur fait autorité : les clients n'envoient que des intentions
(`join`, `build`, `recruit`, `attack`, `recolonize`) et reçoivent l'état du
monde. Toute la validation (coûts, territoire, collisions, biomes) est faite
côté serveur.

## Équilibrage rapide (modifié dans `server/game.js`)

- `START_RES` / `START_RES_WEAK` : réserves de départ / après recolonisation
- `TERRITORY_RADIUS` : rayon constructible autour du château (6,5 tuiles)
- `ARMY_SPEED` / `BATTLE_SECONDS` : vitesse des armées et durée des batailles
- `BUILDINGS` : coûts, production, points de vie de chaque bâtiment
- `SOLDIER_COST` : coût d'un soldat

## Licence

MIT
