"""Construit BasketPerf-Tracker.apk à partir des fichiers du site.

    python android/build.py

Il faut le SDK Android (installé avec Android Studio). La clé de signature est
créée au premier lancement dans <dossier utilisateur>/BasketPerf-cle : en garder
une copie et ne jamais la mettre dans ce repo.
"""
import os
import secrets
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SITE = HERE.parent
OUT = HERE / 'build'
APK = SITE / 'BasketPerf-Tracker.apk'
FILES = ['index.html', 'style.css', 'config.js', 'api.js', 'stats.js', 'notifs.js', 'app.js', 'icon.svg',
         'matchs.html', 'matchs.css', 'matchs.js']
KEYS = Path.home() / 'BasketPerf-cle'
KEY, PASSWORD = KEYS / 'basketperf.p12', KEYS / 'mot-de-passe.txt'

WIN = os.name == 'nt'
EXE, BAT = ('.exe', '.bat') if WIN else ('', '')
default_sdk = Path(os.environ.get('LOCALAPPDATA', '')) / 'Android/Sdk' if WIN else Path.home() / 'Android/Sdk'
SDK = Path(os.environ.get('ANDROID_HOME') or default_sdk)
STUDIO_JDK = Path('C:/Program Files/Android/Android Studio/jbr')
JDK = STUDIO_JDK if STUDIO_JDK.exists() else Path(os.environ.get('JAVA_HOME', ''))
ENV = {**os.environ, 'JAVA_HOME': str(JDK)}


def run(*args):
    subprocess.run([str(a) for a in args], check=True, env=ENV)


def main():
    platform = SDK / 'platforms/android-34/android.jar'
    tools = SDK / 'build-tools/36.0.0'
    for needed in (platform, tools, JDK / f'bin/javac{EXE}'):
        if not needed.exists():
            sys.exit(f'Introuvable : {needed}')

    if KEY.exists() != PASSWORD.exists():
        sys.exit(f'Clé incomplète dans {KEYS} : restaure ta copie avant de continuer.')
    if not KEY.exists():
        KEYS.mkdir(exist_ok=True)
        PASSWORD.write_text(secrets.token_urlsafe(24), encoding='ascii')
        run(JDK / f'bin/keytool{EXE}', '-genkeypair', '-keystore', KEY, '-storetype', 'PKCS12',
            '-storepass:file', PASSWORD, '-alias', 'basketperf', '-keyalg', 'RSA', '-keysize', '4096',
            '-validity', '10000', '-dname', 'CN=BasketPerf Tracker')
        print(f'Clé de signature créée dans {KEYS}')

    shutil.rmtree(OUT, ignore_errors=True)
    for d in ('assets', 'gen', 'classes'):
        (OUT / d).mkdir(parents=True)
    for f in FILES:
        shutil.copy(SITE / f, OUT / 'assets')

    run(tools / f'aapt2{EXE}', 'compile', '--dir', HERE / 'res', '-o', OUT / 'res.zip')
    run(tools / f'aapt2{EXE}', 'link', '-I', platform, '--manifest', HERE / 'AndroidManifest.xml',
        '-A', OUT / 'assets', '--java', OUT / 'gen', '-o', OUT / 'base.apk', OUT / 'res.zip')
    sources = [*(HERE / 'src').rglob('*.java'), *(OUT / 'gen').rglob('*.java')]
    run(JDK / f'bin/javac{EXE}', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-Xlint:-options',
        '-bootclasspath', platform, '-d', OUT / 'classes', *sources)
    run(tools / f'd8{BAT}', '--release', '--min-api', '24', '--lib', platform, '--output', OUT,
        *(OUT / 'classes').rglob('*.class'))
    with zipfile.ZipFile(OUT / 'base.apk', 'a', zipfile.ZIP_DEFLATED) as z:
        z.write(OUT / 'classes.dex', 'classes.dex')
    run(tools / f'zipalign{EXE}', '-f', '4', OUT / 'base.apk', OUT / 'aligned.apk')
    run(tools / f'apksigner{BAT}', 'sign', '--ks', KEY, '--ks-pass', f'file:{PASSWORD}',
        '--v4-signing-enabled', 'false', '--out', APK, OUT / 'aligned.apk')
    run(tools / f'apksigner{BAT}', 'verify', '--print-certs', APK)
    print(f'Terminé : {APK} ({APK.stat().st_size // 1024} Ko)')


main()
