# Mettre BasketPerf en service

GitHub Pages affiche le site, mais ne peut pas garder de données. Les programmes, résultats et vidéos sont donc stockés sur [Supabase](https://supabase.com), que le site et l'application Android utilisent tous les deux.

À faire une seule fois.

## 1. Créer le projet Supabase

1. Crée un compte sur supabase.com, puis un projet (**New project**) dans une région proche de toi.
2. Garde le mot de passe de base de données dans un endroit sûr. BasketPerf n'en a pas besoin.

## 2. Créer la base

1. Ouvre **SQL Editor**.
2. Colle tout le contenu de `supabase.sql`, puis clique sur **Run**.

## 3. Créer les deux comptes

1. Dans **Authentication > Users**, clique sur **Add user > Create new user**.
2. Crée un compte pour l'entraîneur et un pour le joueur, en cochant **Auto Confirm User**.
3. Dans **Authentication > Sign In / Providers**, désactive **Allow new users to sign up**. Sans cela, un inconnu pourrait prendre l'un des deux profils avant vous.

## 4. Relier le site

1. Copie l'adresse du projet (`https://….supabase.co`) et la clé **publishable** (`sb_publishable_…`), dans les réglages du projet, partie **API Keys**.
2. Colle-les dans `config.js`.

La clé *publishable* peut être publique. La clé **secret** (ou `service_role`) donne accès à tout : ne la mets jamais dans ce repo.

## 5. Publier

1. Lance `python android/build.py` pour que l'application contienne la nouvelle adresse.
2. Fais un commit et un push : le site se met à jour en quelques minutes.

## 6. Première connexion

Chacun se connecte avec son compte, choisit **Entraîneur** ou **Joueur**, puis indique son prénom. Ce choix est définitif. Chacun peut ensuite changer son mot de passe dans **Compte**.

## Limites de l'offre gratuite (vérifiées en décembre 2026)

- 1 Go de fichiers en tout et 50 Mo par vidéo. Une minute filmée dans BasketPerf pèse environ 17 Mo. L'entraîneur peut supprimer les anciennes vidéos dans **Compte** : les résultats restent.
- Le projet est mis en pause après une semaine sans utilisation. Il se relance depuis le tableau de bord Supabase.
