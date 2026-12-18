# Mettre BasketPerf en service

GitHub Pages affiche le site, mais ne peut pas garder de données. Les programmes, résultats et vidéos sont donc stockés sur [Supabase](https://supabase.com), que le site et l'application Android utilisent tous les deux.

À faire une seule fois, dans l'ordre. Il faut être connecté à internet et avoir les adresses e-mail de l'entraîneur et du joueur.

## 1. Créer le projet Supabase

1. Crée un compte sur supabase.com, puis un projet (**New project**) dans une région proche de toi.
2. Garde le mot de passe de base de données dans un endroit sûr. BasketPerf n'en a pas besoin.
3. Active la double authentification de ton compte Supabase dans **Account > Security** : ce compte donne accès à toutes les données, vidéos comprises.

## 2. Créer la base

1. Ouvre **SQL Editor**.
2. Colle tout le contenu de `supabase.sql`, puis clique sur **Run**. Si Supabase demande une confirmation, accepte : le script remplace seulement ses propres règles et n'efface aucune donnée.
3. Le résultat doit être un succès, sans message d'erreur en rouge. En cas d'erreur, copie le message et ne passe pas à la suite.

Si tu avais déjà exécuté une version précédente de `supabase.sql`, recommence cette étape avec la nouvelle : elle ajoute ce qui manque et garde tes données. Fais-le **avant** de publier la nouvelle version du site.

## 3. Créer les deux comptes

1. Dans **Authentication > Users**, clique sur **Add user > Create new user**.
2. Crée un compte pour l'entraîneur et un pour le joueur, avec une adresse e-mail et un mot de passe long et différent. Si la case **Auto Confirm User** est proposée, coche-la. N'utilise pas **Send invitation** : BasketPerf ne gère pas ces liens.
3. Dans **Authentication > Sign In / Providers**, désactive **Allow new users to sign up**. Sans cela, un inconnu pourrait prendre l'un des deux profils avant vous. Fais-le avant l'étape 4.

## 4. Relier le site

1. Dans le projet Supabase, ouvre **Connect** : tu y trouves l'adresse (`https://….supabase.co`) et la clé **publishable** (`sb_publishable_…`). La clé est aussi dans **Settings > API Keys**.
2. Colle-les entre les guillemets de `url` et `key` dans `config.js`.

La clé *publishable* peut être publique. La clé **secret** (ou `service_role`) donne accès à tout : ne la mets jamais dans ce repo.

## 5. Publier

1. Dans `android/AndroidManifest.xml`, augmente `versionCode` de 1 et change `versionName`.
2. Lance `python android/build.py` pour que l'application contienne la nouvelle adresse.
3. Fais un commit et un push : le site se met à jour en quelques minutes.
4. Sur chaque téléphone, télécharge l'application depuis le site et installe-la par-dessus l'ancienne. Sans cela, elle reste en démonstration.

## 6. Première connexion

Connectez-vous tous les deux dès que le site est publié.

1. Si la démonstration est ouverte, quitte-la dans **Compte > Quitter la démonstration**.
2. Chacun se connecte avec son compte, choisit **Entraîneur** ou **Joueur**, puis indique son prénom. Ce choix est définitif.
3. Chacun change son mot de passe dans **Compte**.

Si l'application avertit que les inscriptions sont encore ouvertes, reviens à l'étape 3 avant de choisir ton profil. Si un profil est « déjà pris » alors qu'aucun de vous deux ne l'a choisi, arrêtez-vous : un inconnu l'a pris.

## 7. Vérifier que tout marche

1. L'entraîneur crée un programme pour aujourd'hui, avec un exercice à vidéo obligatoire.
2. Le joueur le voit apparaître en moins d'une minute, note ses lancers et envoie une courte vidéo : l'exercice passe à « Fait ».
3. L'entraîneur regarde la vidéo et envoie un commentaire audio, que le joueur peut écouter.
4. Sur son téléphone, chacun ouvre **Compte > Activer les notifications**. Si elles n'arrivent pas quand l'application est fermée, retire BasketPerf de l'économie de batterie dans les réglages Android.

## 8. Relier Google Agenda (facultatif)

Le lien iCal passe par une petite fonction Supabase, à installer une seule fois.

1. Dans Supabase, ouvre **Edge Functions**, puis **Deploy a new function > Via Editor**.
2. Nomme-la exactement `calendar`. Remplace tout le code proposé par le contenu de `supabase/functions/calendar/index.ts`, puis clique sur **Deploy function**.
3. Dans les réglages de la fonction, désactive la vérification du JWT (**Verify JWT** ou **Enforce JWT verification**), puis enregistre. Google Agenda ne peut pas se connecter : c'est le lien secret qui protège les séances.
4. Dans BasketPerf, ouvre **Compte > Google Agenda > Afficher le lien**. Le message « Le lien marche » doit apparaître.
5. Sur un ordinateur, dans Google Agenda : à côté de **Autres agendas**, clique sur **+**, puis **À partir de l'URL**. Colle le lien, puis **Ajouter l'agenda**. Il apparaît aussi dans l'application Google Agenda du téléphone.

Le joueur et l'entraîneur ont le même lien ; chacun l'ajoute s'il veut. Quiconque a ce lien voit les séances : s'il a circulé, touche **Créer un nouveau lien**, puis remplace l'ancien dans Google Agenda.

Google relit l'agenda quelques fois par jour seulement : un changement fait dans BasketPerf peut mettre plusieurs heures à y apparaître.

## Limites de l'offre gratuite (vérifiées en décembre 2026)

- 1 Go de fichiers en tout et 50 Mo par vidéo. Une minute filmée dans BasketPerf pèse environ 17 Mo. L'entraîneur peut supprimer les anciennes vidéos dans **Compte** : les résultats restent. Les vidéos de démonstration comptent aussi dans cette place, pas les liens YouTube.
- Le projet est mis en pause après une semaine sans utilisation. Il se relance depuis le tableau de bord Supabase.
