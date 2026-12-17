# BasketPerf Tracker

Site pour noter ses stats de basket après chaque match, voir ses moyennes et suivre sa progression.

- Ouvrir `index.html` dans un navigateur suffit : rien à installer.
- Les matchs sont enregistrés dans le navigateur. « Exporter » et « Importer » servent à les sauvegarder ou à changer d'appareil.

| Fichier | Rôle |
|---|---|
| `index.html` | structure de la page |
| `style.css` | apparence, thèmes clair et sombre |
| `script.js` | calculs, graphique, enregistrement |
| `android/` | application Android, qui embarque les fichiers ci-dessus |
| `BasketPerf-Tracker.apk` | application à installer, téléchargée depuis le site |

## Mettre à jour l'application Android

Après une modification du site :

1. Dans `android/AndroidManifest.xml`, augmenter `versionCode` de 1 et changer `versionName`.
2. Lancer `python android/build.py` (il faut Android Studio).
3. Envoyer la nouvelle APK avec un commit et un push.

La clé de signature est dans `BasketPerf-cle`, dans le dossier utilisateur. En garder une copie et ne jamais la mettre dans ce repo : sans elle, l'application installée ne peut plus être mise à jour.
