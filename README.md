# RoyaltyLord

Jeu de gestion de royaume médiéval en 2D vue de dessus (sprites du pack Kenney
« Medieval RTS », interface rétro pixel art) inspiré des jeux de ferme classiques. Fondez votre royaume sur un continent
généré aléatoirement, nourrissez votre peuple, amassez bois, pierre et or, recrutez
des soldats et envoyez vos armées écraser les châteaux voisins.

## Jouer en ligne (GitHub Pages)

Le jeu est jouable directement à l'adresse :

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
- Recrutez des soldats à la caserne (14 nourriture + 5 or chacun), avec le bouton ⚔ du panneau « Royaumes ».
- Guerre ultra simple : **cliquez le château ennemi** (curseur de visée),
  réglez le nombre de soldats et envoyez l'assaut ⚔. L'île entière voit
  l'armée traverser la carte tuile par tuile.
- Bataille contre les défenseurs (avantage au défenseur), puis **sac du
  château** si plus personne ne résiste : 30 % des ressources sont pillées.
- Un château tombé à 0 point de vie détruit le royaume : son propriétaire
  peut fonder un nouveau royaume sur d'autres terres (réserves réduites).
  Chaque château renversé rapporte une **couronne**.
- Les châteaux se régénèrent lentement quand la paix revient.

### Boucles de progression (simple & addictif)
- **Objectif guidé permanent** : la grande bannière du haut affiche TOUJOURS
  quoi faire (icône + barre + récompense en or) ; une flèche dorée rebondit
  sous la bannière et le bouton à presser pulse d'une lueur dorée —
  impossible de se perdre.
- **Tutoriel intégré** : la partie s'ouvre sur une suite d'objectifs fixes
  (ferme → bûcheron → maison → carrière → caserne → soldats → impôts) qui
  enseignent le jeu geste par geste, chacun récompensé en or et XP. Les
  missions ensuite s'enchaînent sans temps mort.
- **Impôts à encaisser** : l'or du château s'accumule dans un coffre (pièce
  pulsante au-dessus du donjon) — un clic sur le château l'encaisse dans
  une gerbe de pièces : une petite boucle active entre deux constructions.
- **Combo de construction** : enchaîner des bâtiments en moins de 12 s fait
  grimper le compteur 🔥 (x2, x3, ... jusqu'à x10) — chaque maillon rapporte
  un bonus d'or et d'XP, affiché en texte flottant au-dessus du château.
- **Niveaux d'XP** : bâtir, recruter, piller, conquérir et réussir des
  missions font avancer la barre d'XP (⭐ dans la barre du haut). Chaque
  niveau renforce la production du royaume de +2 % et verse une prime d'or.
- **Saisons visibles** : la neige tombe à l'hiver (récoltes -50 %), les
  feuilles tournoient à l'automne ; chaque changement de saison teinte
  l'écran d'un flash.
- **Alertes sans texte** : une armée ennemie en marche vers votre château
  allume une vignette rouge pulsante sur les bords de l'écran (et une corne
  retentit) ; la ligne du royaume attaquant pulse en rouge dans le
  classement ; les armées en marche soulèvent de la poussière.
- **Guerre lisible** : la barre d'assaut montre vos soldats face aux
  défenseurs rivaux et aux points de vie de leur château — comparer avant
  d'attaquer tient en un regard. L'IA ne vous attaque jamais dans les 2,5
  premières minutes : le temps d'apprendre.
- **Feedback permanent** : sons (construction, recrue, bataille, alarme,
  butin, fanfares), textes flottants (+or, +1 ⚔, +1 habitant), confettis,
  secousse de caméra quand un château tombe — tout se joue à l'image et au
  son, presque aucun texte à lire en jeu.

### Mode solo (en ligne, sans serveur)
- Moteur de jeu embarqué identique au serveur : économie, population,
  guerre et annonces fonctionnent entièrement dans le navigateur.
- Trois royaumes rivaux pilotés par l'IA : ils construisent, recrutent
  et partent en campagne dès que leur armée est prête — contre leurs
  pairs d'abord, contre vous seulement après les 2,5 premières minutes
  (grâce du début de partie).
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
- Annonces partagées (toasts, en toute sobriété) : château attaqué,
  château tombé, famine. Rien d'autre.

### Présentation
- Toutes les textures viennent d'internet : sol et sprites du monde du
  pack Kenney « Medieval RTS », icônes d'interface Twemoji, drapeaux des
  royaumes teintés (game-icons.net) — rien n'est dessiné par le code.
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

## Commandes

| Action | Contrôle |
| --- | --- |
| Déplacer la caméra | ZQSD / WASD / flèches |
| Recentre sur votre château | Espace |
| Zoom | Molette |
| Construire | bouton dans la barre du bas, puis clic sur une tuile verte |
| Annuler le placement | clic droit ou Échap |
| Recruter | bouton ⚔ du panneau « Royaumes » à droite |
| Attaquer | clic sur le château ennemi (curseur ⌖), régler le curseur puis envoyer ⚔ |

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
  js/assets.js    assets Kenney téléchargés (data URI PNG)
  js/sounds.js    sons téléchargés (data URI OGG, CC0)
  js/snd.js       gestionnaire audio WebAudio (lecture, mute, autoplay)
  js/sprites.js   chargement des assets (Kenney, Twemoji, game-icons)
  js/engine.js    moteur solo : portage navigateur de la logique serveur + IA
  js/net.js       transport réseau (WebSocket multijoueur / moteur solo)
  js/ui.js        HUD, construction, guerre (barre d'attaque), missions, toasts
  js/game.js      moteur de rendu top-down, caméra, interactions
  assets/         fichiers d'assets téléchargés (SVG Twemoji, drapeau game-icons)
index.html   page servie par GitHub Pages (charge public/)
.nojekyll
```

Le dossier `public/` est la **source unique du jeu** : le serveur Node.js le
sert sur `http://localhost:3000` et GitHub Pages sert le `index.html` racine
qui charge `public/` (css, js, assets).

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

## Crédits

Toutes les textures et tous les sprites du jeu sont des assets **téléchargés
sur internet** — rien n'est dessiné par le code du jeu :

- **Tuiles de sol et sprites du monde** (bâtiments, arbres, rochers,
  personnages, feu de bataille) : pack [Kenney « Medieval RTS »](https://kenney.nl/assets/medieval-rts),
  licence **CC0**. Fichiers PNG téléchargés puis embarqués en data URI dans
  `public/js/assets.js` (tuiles rééchantillonnées en 16x16, sprites
  rognés de leur padding transparent).
- **Icônes d'interface** (nourriture, bois, pierre, or, population, épée,
  couronne, crâne) : emoji [**Twemoji**](https://github.com/jdecked/twemoji),
  licence **CC-BY 4.0** — SVG vectoriels servis localement depuis
  `public/assets/twemoji/` avec repli CDN jsdelivr ; crédit également
  affiché sur l'écran titre du jeu.
- **Drapeaux des royaumes** : « Flag objective » de
  [**game-icons.net**](https://game-icons.net/) (Delapouite), licence
  **CC-BY 3.0** — SVG servi localement (`public/assets/flag-objective.svg`)
  puis teint à la couleur de chaque royaume.

- **Sons** (construction, recrue, bataille, alarme, butin, fanfares) :
  pack [« 80 CC0 RPG SFX » de rubberduck](https://opengameart.org/content/80-cc0-rpg-sfx),
  licence **CC0** — fichiers OGG téléchargés depuis OpenGameArt.org puis
  convertis en mono 32 kHz et embarqués en data URI dans `public/js/sounds.js`
  (lecture WebAudio par `public/js/snd.js`, mute persistant, réveil au
  premier geste utilisateur).

## Licence

MIT
