# STF V4.2 — guía para Claude

Simulador de torneos estilo battle royale + modo Jugar en 3D, todo en el navegador (HTML + módulos ES,
sin build ni backend, datos en `localStorage`). La app vive en `nuevo_simulador/`; el `README.md` tiene
la estructura general. **El usuario escribe en español: responde en español.** Los nombres, iconos y
textos del juego son propios (no copies los de ningún juego real).

## Ejecutar y probar

- Servidor estático: configuración **`stf-v4`** de `.claude/launch.json` (puerto 8082, raíz
  `nuevo_simulador`). Arráncalo con la herramienta de preview, nunca con Bash.
- Páginas: `http://localhost:8082/` (simulador / torneos) y `http://localhost:8082/jugar.html` (modo Jugar).
- No hay tests: se verifica en el navegador. `node --check fichero.js` sirve para la sintaxis.
- El panel de navegador del entorno va a 1-2 FPS (GPU); no es una regresión. Para probar física o
  movimiento, ejecuta la lógica en bucle por JS (p. ej. `Human.frame` a 0,05 s) en vez de esperar frames.
- Ganchos de depuración:
  - `window.__play` en `jugar.html`: `{ match, human, view }`. Empezar partida:
    `document.getElementById('play').click()`
    (espera a que el mapa esté generado). Para que no te maten mientras pruebas: `__play.human.takeDamage = () => {}`,
    pero abriendo `jugar.html?sinhilo`: sin eso la partida va en un hilo (`__play.local`) y `__play.match` es solo una copia para dibujar.
  - Rendimiento: con la gráfica dedicada manda el procesador, y lo que más pesa son los bots de la partida que se dibuja (el
    invitado online no los lleva y por eso le va mejor). Three gasta `Math.random` al crear objetos: para repetir una partida, ojo.
  - `window.sim` en `index.html`: la `Simulation` del torneo en curso (`sim.human`, `sim.humanState`,
    `sim.queue`, `sim.humanMatch()`). Botón de empezar torneo: `#btn-init-tournament`.
  - Banco de pruebas de la IA (`js/ai/Bench.js`, en `index.html`): `B = await import('/js/ai/Bench.js')`,
    `await B.start({ lobby: 'pros' })`, `await B.step(30)` (máx. ~30 s por llamada) y `B.report()`;
    `B.finish()` deja el localStorage como estaba. Mide muertes (tormenta, rotando), materiales por fase, etc.
- En este Windows los heredocs largos de Bash fallan a veces ("unexpected EOF"): para ediciones
  grandes escribe un script Python en el scratchpad con Write y ejecútalo.

## Unidades y convenciones

- Mapa en unidades 0–100; **1 unidad = 8 m** (`S = 8`). `World` usa una rejilla de 400×400 celdas
  (`CELL` = 0,25 unidades = 2 m).
- Construcción: casilla `TILE` = 0,5 unidades (4 m), piso `LEVEL_H` = 4 m, rejilla de media pared
  (`base` 0 o 2). Piezas `{ kind, gx, gy, lvl, dir, base, … }`; las del mapa están en
  `World.mapMatch.builds` con `static: true` y huecos (`hole`) para puertas y ventanas.
- Interiores de edificios: la IA no entra (celdas bloqueadas); el humano sí (`World.isIndoor`).
- Jugador humano: `HUMAN_ID = 999999`; `Human.makeHuman(p)` convierte un `MatchPlayer` en controlado
  por teclado. Los bots ensayan su caída con la física
  del jugador (`Human.dropStep`) y eligen cuándo saltar y si caen en azotea, puerta o cofre (`js/ai/Landing.js`).
- Puntuación de torneo: bajas al momento (`scoring.kill`), colocación al caer
  (`scoring.placements[puesto]`).
- Modo **Reload** (morir y reaparecer): motor en `js/Reload.js` y `js/reloadRules.js`, guía en `docs/RELOAD.md`, prueba
  `node nuevo_simulador/tests/reload.mjs`. No confundir con `rebootMode`.
- La partida que se dibuja en 3D reparte cada paso de 50 ms entre varias imágenes (`Match.spread`, lo llama el visor): entre
  imagen e imagen puede haber un paso a medias; antes de guardar o leer la partida entera, `match.finishTick()`.
- Preferencias del jugador en `localStorage` con prefijo `stf_play_` (spot, controles, sensibilidad,
  participar en torneo…).

## Mapa del código por tema

El trabajo está repartido en conversaciones por tema. Cada una debe quedarse en sus archivos;
si necesitas tocar un archivo de otro tema, que sea un cambio mínimo y dilo en el resumen.

| Tema | Archivos |
|---|---|
| Modo Jugar: jugabilidad | `js/play/Human.js`, `js/play/controls.js`, `js/play/spot.js`, `js/play/main.js`, `js/play/localGame.js` y `js/play/localWorker.js` (la partida del modo Jugar en un hilo aparte, con el mismo sistema que el online: la página lleva a tu jugador y dibuja una copia; si el hilo falla, sigue en la página), `js/play/awayMatch.js` (lo mismo para la partida del torneo en la que juega alguien y para las salas con invitados: es el mismo objeto de partida, que un hilo va poniendo al día; a cámara rápida vuelve a la página; `?sinhilo` lo quita; una acción nueva del jugador tiene que mandarse con `p.netSend` y atenderse en `net/Host.js`), `js/play/Sound.js`, `js/play/EventSounds.js` (sonidos de rivales cerca y de acciones propias), `js/play/SoundRadar.js` (accesibilidad: esos sonidos, menos obras, pico y puertas, y los disparos, como símbolos alrededor de la mira; un sonido nuevo de un rival debe pasar también por `PlayView.seeSound`), `js/Stamina.js` (velocidades, estamina del sprint y salto esprintando, comunes al jugador y los bots; prueba `node nuevo_simulador/tests/movement.mjs`), `js/Cloak.js` (bruma de bolsillo: invisibilidad del jugador y los bots; prueba `node nuevo_simulador/tests/cloak.mjs`), `js/Carry.js` (derribados: arrastrarse y llevarlos a cuestas, también los bots) y `js/Downed3D.js` (sus posturas), `js/DeathDrone3D.js` (al caer: el farol volador que se lleva al personaje hecho holograma; quién y con qué lo apunta `Match.noteDeath` en `p.deathBy`), entrada en `js/play/PlayView.js` |
| HUD e interfaz del modo Jugar | HUD en `js/play/PlayView.js`, `css/play.css`, `jugar.html`, `js/play/names.js`, `js/gpuNotice.js` (aviso si el navegador va con la gráfica integrada; arreglo en `descargas/activar_grafica_potente.bat`), `img/items/` |
| Construcción y edición | `js/Builds.js`, `js/Builds3D.js`, `js/BuildFx3D.js` (trozos que llegan al montar y saltan al romper), `js/mapBuilds.js` (construcciones que ya están en el mapa al empezar y edita cualquiera: la silla de Silla Madera); al editar, lo que se queda sin apoyo se rompe (prueba `node nuevo_simulador/tests/edits.mjs`) |
| IA de los bots | `js/ai/Brain.js`, `js/MatchPlayer.js` |
| Mapa y gráficos 3D | `js/World.js`, `js/Towns3D.js`, (tejados de las casas: rampas de la cuadrícula, piezas con `q.tj`, y desván hueco con escalera y cofres: opción `attic` de `shell`; el pabellón de fútbol, `A.pitch`, es una nave con las opciones `nave` y `arch`), `js/townDoors.js` (puertas de los edificios, sin gráficos: vale en un hilo; `Towns3D` las dibuja), `js/Viewer3D.js`, `js/Terrain3D.js`, `js/Vegetation3D.js`, `js/Decor3D.js`, `js/KitShapes.js` (piezas finas de los edificios: cantos, tejas, marcos), `js/Objects3D.js` (objetos de la calle y cofre, modelados por código), `js/Atmosphere3D.js` (luz, cielo y horas del día: `TIMES`; cada partida tiene la suya, `timeOf`), `js/ShadowCache.js` (sombras de lo que no se mueve, dibujadas una vez), `js/FinalPass.js` (brillo, tono y color en una pasada), `js/RebootVans3D.js`, `js/Foliage3D.js` (copas de hojas y viento), `js/Grass3D.js` (hierba de cerca por todo el campo, hecha en la gráfica; sale de la misma mezcla que el suelo), arbustos grandes (tipo `bush`, los coloca `Terrain3D.addBigBushes`): esconden a quien está dentro, jugador o bot (`World.bushOf`, y la regla en `World.hasLineOfSight`; qué le delata y cómo los usan y registran los bots, en `js/ai/Bush.js`), `js/Sidewalks.js` (dónde hay acera y cuánto sube el suelo, 16 cm: vale en un hilo y cuenta en `groundAt`) y `js/Sidewalks3D.js` (su malla), `js/InstanceCull.js` (dibuja solo las piezas de pueblos, árboles y matas que se ven; las mallas originales siguen mandando, en la capa `HIDDEN`) y `js/ActorCull.js` (lo mismo con los personajes, con menos polígonos de lejos), `js/ContactShadows3D.js` (mancha suave bajo los pies de cada personaje), `js/ActorMatrices.js` (posición y esqueleto de los personajes: solo se recalculan con postura nueva), `js/PaintedGround.js` (texturas pintadas del suelo), `js/FrameBudget.js` (rendimiento con mucha gente: a quién se anima en cada fotograma y regulador de sombras y resolución), `js/Fx3D.js` (polvo, humo y trozos), `js/Shots3D.js` (disparos: fogonazo, trazo de la bala, impactos según el material y destello del escudo), `js/Furniture3D.js` (formas de los muebles de los interiores, modeladas por código) y `js/furnitureSets.js` (sus medidas, conjuntos y estancias), `js/Bodies3D.js` (los 7 cuerpos base y los trajes esculpidos: los une en una malla y los pinta por zonas; archivos `models/personajes/reparto/*.bin`, que se rehacen con `herramientas/cuerpos/esculpir.py` en Blender: cuerpos y trajes en `reparto.py`, formas en `formas.py`), `js/Outfit3D.js` (reparto propio: once personajes originales, `CAST`: colores y piezas sueltas como cascos, mochilas y faldones), `js/Gliders3D.js` (alas delta y paraguas, uno por personaje) y `js/Air3D.js` (posturas de la caída, abrir y guardar el ala), `js/SkyCoach3D.js` (el autocar volador del salto, el mismo en todos los modos; `img/bus.png` es su vista desde arriba), `js/vigias.js` (Vigías de tormentas: sitios y reglas del barómetro que enseña un círculo más) y `js/Vigia3D.js` (su modelo), `js/Beacon3D.js` (luz giratoria de la torre de control), `models/skins/` (skins `.glb` publicadas con el juego: `skins.json` es la única lista: lo que no está, o lleva `visible: false`, no sale en el juego, tampoco el reparto propio; instrucciones en `LEEME.md`; `herramientas/blend_a_glb.bat` saca el `.glb` de un `.blend` y, si se le da autor y licencia, lo mete en la carpeta y en `skins.json`), `js/Motion3D.js` (el movimiento del cuerpo sobre las animaciones: caderas hacia donde se avanza, giros, inclinación, mirada, daño y pies en las cuestas), `js/HealPose3D.js` (animación de curarse: beber el mini escudo o vendarse), `js/CastPicks3D.js` (el pico de cada personaje; la lista y la elección de skin y pico, `skinChoices` / `chooseSkin` / `choosePick`…, en `js/SkinStore.js`), `js/castStyles.js` (estilos del reparto; el id es `skin@estilo`), `js/lookPicker.js` (ventana para elegir skin, estilo, pico y ala: `openLook()`, `js/mapImage.js` (la imagen del mapa en 2D y sus alturas, para todos los mapas: `drawMap`, `liftAt`; archivos `data/mapa.webp` y `data/mapa_alturas.json`, que el editor rehace al publicar) y `js/MapShot3D.js` (la foto inclinada del mundo 3D), editor de mundo (`editor.html`, `js/editor.js`, `js/WorldEdits.js`, `css/editor.css`, `data/mundo.json`) |
| Simulador de torneos | `js/Simulation.js`, `js/pointsQueue.js` (emparejamiento por puntos en los open; prueba `node nuevo_simulador/tests/points.mjs`), `js/Match.js`, `js/fast/QuickLive.js` y `js/fast/quickLog.js` (partidas ligeras: las que no caben en los hilos cuando alguien juega; cupo en `LiveThreads.fits`), `js/fast/LiveThreads.js` (reparte en hilos las partidas del torneo que nadie mira; en la página queda la abierta; las del jugador y los invitados van cada una en su hilo, `js/play/awayMatch.js`; del resto, una ficha `_thin`) con su hilo `js/fast/liveWorker.js` y lo común a todos los hilos en `js/fast/workerEnv.js`, `js/matchState.js` (una partida a texto y de vuelta: guardado, hilos y online; un campo nuevo que deba sobrevivir se repone en `rehydrateMatch`), `js/storage.js` y `js/checkpointWorker.js` (guardado comprimido; para saber si hay torneo guardado, `peekTournament`, que solo lee la cabecera), parte de torneo de `js/main.js`, `js/tournament-presets.js`, `index.html` |
| Torneo + jugador humano | `js/play/tournament.js` (y sus enganches en `Simulation.js` / `main.js`) |
| Carrera, jugadores y menús | `js/career.js`, `js/menu.js`, `js/localdb.js`, `js/Player.js`, `js/PlayerCard.js`, `js/Stats.js`, `js/careerFormat.js` (formatos por jugadores por partida), `js/circuit.js` (circuito y calendario de la temporada), `js/circuitUI.js` (ventana para elegir el circuito y sus resúmenes), `js/cupRules.js` (reglas de Winners, Bounty y Reverse Cup), `js/spotPairs.js` (doble spot de los dúos: reglas), `js/spotMap.js` (mapa de spots con las áreas reales y ventana para marcarlos), `js/spotMoves.js` (cambios de spot; enganche de 1 línea en `Simulation.returnToQueue`), `js/fast/` (simulación rápida de la Carrera: el motor real, cada partida en un hilo; al avanzar el calendario, `InstantTournament.js` + `quickMatch.js`: partidas sin gráficos calibradas con el motor real) |

Archivos compartidos con cuidado: `js/play/PlayView.js` (entrada vs HUD), `js/main.js` (torneo vs
menús), `js/Match.js` (IA vs torneo), `js/constants_utils.js` (datos comunes).

## Git

Esta carpeta (`STF - V4.2`) es la versión activa: todo el trabajo nuevo se hace aquí y es lo que se sube a
GitHub (`origin`, rama `main`). `STF - V4.1` queda congelada (etiqueta `v4.1`); no se edita.


Repositorio en `main`. Trabaja en tu rama, commits pequeños con mensaje en español, y no hagas
push ni merge a `main` sin que el usuario lo pida.
