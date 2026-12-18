# BasketPerf Tracker

Programme d'entraînement de basket partagé entre un entraîneur et un joueur, sur le web et en application Android.

- **Entraîneur** : crée les programmes, peut modifier ceux du joueur, et les exercices (panier, dribble, passe, jeu de pieds, défense, rebond, autre), ajoute si besoin une démonstration (vidéo ou lien YouTube), fixe les objectifs, regarde les vidéos, commente par écrit ou en audio.
- **Joueur** : voit ce qu'il a à faire dans la journée et les démonstrations, place ses séances dans son agenda et choisit leur heure, se crée des programmes, s'ajoute des exercices, compte ses paniers, envoie ses vidéos.
- **Les deux** : agenda jour, semaine ou mois, lien iCal pour Google Agenda, assiduité, précision au tir, carte de tir, réussite par geste et par main, volume et suivi par exercice.

Un programme a des jours fixes, un nombre de jours par semaine que le joueur place lui-même, ou un seul jour. Une séance jamais placée compte comme manquée à la fin de la semaine.

L'agenda ressemble à Google Agenda : une séance par programme et par jour, à l'heure choisie par le joueur (18 h pendant 1 h tant qu'il n'a rien choisi). Une heure peut valoir pour un seul jour, ou devenir l'heure habituelle à partir d'aujourd'hui ; le passé ne bouge pas. Le joueur et l'entraîneur ont le même lien iCal, à ajouter s'ils le veulent dans leur Google Agenda, qui le relit quelques fois par jour.

Chaque exercice a une catégorie :
- **Panier** : un geste (tir, lancer franc, lay-up, reverse, euro step, floater, bras roulé, dunk, claquette), une main si elle compte, une position, des réussis sur des lancers.
- **Dribble** : en aller-retour (distance et enchaînement gauche/droite), sur place ou en parcours (geste, main, un ou deux ballons, durée ou nombre).
- **Passe**, **Jeu de pieds** (avec le pied de pivot), **Défense**, **Rebond** : un geste au choix, puis des réussis sur des essais, une quantité, ou une simple case.
- **Autre** : footing, musculation… une quantité ou une case.

La précision au tir et la carte de tir ne comptent que les tirs et les lancers francs ; les finitions, passes et rebonds ont leur propre ligne dans « Réussite par geste ».

Pour les paniers, le nombre de lancers fixé par l'entraîneur ne peut pas être dépassé. Sans nombre, le joueur tire autant qu'il veut et coche « J'ai fini mes lancers ».

Le joueur peut ajouter un exercice à n'importe quelle journée : le sien, ou un de ceux que l'entraîneur lui a déjà donnés. Cette liste garde tout, même un exercice ou un programme supprimé. Un exercice ajouté compte dans le suivi s'il est fait, et ne compte jamais comme un manque.

Le joueur peut aussi se créer un programme complet, comme l'entraîneur, sans vidéo de démonstration (un lien YouTube suffit). Il compte comme les autres dans le suivi et les manques. L'entraîneur est prévenu, voit le programme et peut le modifier ou le supprimer ; le joueur ne modifie que les siens.

Le joueur peut recevoir des notifications : programme terminé, rappel les jours d'entraînement, commentaire de l'entraîneur. L'entraîneur est prévenu le lendemain matin d'un entraînement manqué ou incomplet, et quand le joueur s'ajoute un exercice ou se crée un programme. Application Android fermée, les rappels arrivent à l'heure choisie ; les commentaires, les ajouts et le bilan de la veille sont cherchés toutes les 15 minutes environ. Sur le site, les notifications n'arrivent que si la page est ouverte.

Un exercice est fait quand la quantité demandée est atteinte et, si elle est obligatoire, quand la vidéo est envoyée.

Pour la mise en service, voir [INSTALLATION.md](INSTALLATION.md). Tant que `config.js` est vide, le site tourne en démonstration avec des données d'exemple.

| Fichier | Rôle |
|---|---|
| `index.html`, `style.css` | page et apparence |
| `config.js` | adresse du serveur |
| `api.js` | accès aux données, démonstration |
| `stats.js` | agenda, calculs, terrain, graphiques |
| `notifs.js`, `sw.js` | notifications ; `sw.js` sert seulement sur le site |
| `app.js` | écrans de l'entraîneur et du joueur |
| `supabase.sql` | base de données et règles d'accès |
| `supabase/functions/calendar/` | lien iCal de l'agenda, installé à part dans Supabase |
| `matchs.*` | stats de match, gardées sur l'appareil |
| `android/` | application Android, qui embarque les fichiers ci-dessus |
| `BasketPerf-Tracker.apk` | application à installer, téléchargée depuis le site |

## Mettre à jour l'application Android

Après une modification du site :

1. Dans `android/AndroidManifest.xml`, augmenter `versionCode` de 1 et changer `versionName`.
2. Lancer `python android/build.py` (il faut Android Studio).
3. Envoyer la nouvelle APK avec un commit et un push, puis la réinstaller sur les téléphones.

La clé de signature est dans `BasketPerf-cle`, dans le dossier utilisateur. En garder une copie et ne jamais la mettre dans ce repo : sans elle, l'application installée ne peut plus être mise à jour.
