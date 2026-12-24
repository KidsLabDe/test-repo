# VALDORA

Open-World-Fahrspiel für den Browser, am PC und am Handy. Du startest im GT3 RS an einem Alpensee
und fährst, wohin du willst: Bergpass, Dörfer, Wald, Autobahn, Hafenstadt, Rennstrecke, Steilküste, Flugfeld.

## Starten

Das Spiel besteht aus statischen Dateien, es gibt keinen Build-Schritt. Es braucht nur einen Webserver:

```sh
cd valdora
python3 -m http.server 8000
# http://localhost:8000
```

Nötig ist ein Browser mit WebGL 2 (aktuelle Versionen von Chrome, Edge, Firefox, Safari).

## Steuerung

| Taste | Funktion | Gamepad |
| --- | --- | --- |
| W A S D / Pfeile | Fahren, laufen | Trigger, linker Stick |
| Leertaste | Handbremse, zu Fuß springen | A |
| F | Ein- und aussteigen, Autos nehmen | Y |
| G | Aufgabe am Startpunkt beginnen | X |
| C / Maus ziehen | Kamera wechseln / umsehen | B / rechter Stick |
| M | Karte, Klick setzt eine Route | Zurück |
| Q / E | Schalten (manuell) | LB / RB |
| H, L, N | Hupe, Licht, Radio | L3, Steuerkreuz |
| R, B | Auto aufrichten, Blick zurück | Steuerkreuz links |
| Esc | Pause | Start |

Am Handy: links wischen zum Lenken (oder Pfeiltasten, siehe Einstellungen), rechts Gas, Bremse, Handbremse.

## Was es gibt

- 5 × 5 km Welt mit rund 57 km Straßen, Tag-Nacht-Wechsel, Regen und nassem Asphalt mit Spiegelungen
- 10 Fahrzeuge mit eigener Fahrphysik, Verkehr mit Ampeln, Fußgänger, Polizei mit Fahndungsstufen
- 6 Rennen mit Medaillen, Kurierfahrten, Drift-Wertung, Fluchtfahrt, Blitzer, Sprünge, versteckte Falkenaugen
- Garage mit Lackfarben und weiteren Autos, Spielstand im Browser
- Vier Grafikstufen, die Auflösung passt sich automatisch der Bildrate an

## Aufbau

| Pfad | Inhalt |
| --- | --- |
| `js/game.js` | Spielschleife, Kamera, Figur, Regeln |
| `js/gfx.js` | Renderer: HDR, Schatten, Spiegelungen, Nebel, Himmel, Tageszeiten |
| `js/drive.js` | Fahrphysik (120 Schritte pro Sekunde) |
| `js/life.js` | Verkehr, Fußgänger, Polizei, Gegner |
| `js/missions.js`, `js/hud.js`, `js/audio.js`, `js/input.js`, `js/fx.js` | Aufgaben, Oberfläche, Klang, Eingabe, Effekte |
| `js/world.js`, `terrain.js`, `roads.js`, `city.js`, `plants.js`, `scatter.js`, `cars.js`, `people.js` | Welt und Modelle |
| `tools/bake-world.mjs` | erzeugt die Weltdaten in `assets/world` neu |
| `tools/make-gt3rs.mjs` | baut das GT3-RS-Modell aus dem Ausgangsmodell |
| `tools/pack.mjs` | wandelt GLB-Modelle in JSON und WebP um, damit jeder Webserver sie ausliefert |
| `tools/dev.html` | Testansicht für einzelne Kamerapositionen |

## Lizenzen

- **GT3 RS** (`assets/mdl/gt3rs.json`): umgebaut aus [„(FREE) Porsche 911 Carrera 4S“](https://sketchfab.com/3d-models/free-porsche-911-carrera-4s-d01b254483794de3819786d93e0e1ebf)
  von [Karol Miklas](https://sketchfab.com/karolmiklas), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
  Geändert wurden unter anderem Heckflügel, Front, Schweller, Hauben, Felgen und Beschriftung. Das geänderte Modell steht unter derselben Lizenz.
- **Texturen, Himmel, Felsen, Pflanzen**: [Poly Haven](https://polyhaven.com), CC0
- **three.js** (`vendor/`): MIT, siehe `vendor/three.LICENSE.txt`

Inoffizielles Fan-Projekt. Porsche, 911 und GT3 RS sind Marken der Dr. Ing. h.c. F. Porsche AG, es besteht keine Verbindung.
