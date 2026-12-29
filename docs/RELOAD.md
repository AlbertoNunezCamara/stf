# Modo Reload

Se activa con `createMatch({ …, reload: true })` (en torneos, `sim.reload = true`). No es `rebootMode`
(ahí quien gana ya no vuelve a la cola). Reglas y valores: `js/reloadRules.js`. Motor: `js/Reload.js`.
Prueba: `node nuevo_simulador/tests/reload.mjs`. El modo normal no puede cambiar: `tests/parity.mjs 20`.

## Reglas

Comunes
- Al morir se suelta todo. Se vuelve cayendo desde la altura del dirigible, sobre tierra y dentro de la zona que
  hay al salir y la que habrá al aterrizar (en el aire la tormenta también quita vida). El punto lo elige el juego; la caída la controla cada uno.
- El ala se abre sola a 30 m (también al salir del dirigible). En el modo normal sigue en 60 m.
- Botín al volver: fases 0-1, 100 madera y fusil común; 2-3, 150/50 y fusil y escopeta especiales (poco común) y 3 minis;
  4 en adelante, 150/100/50, fusil y escopeta superespeciales (raro), 3 minis y 3 salpicones. 80 y 20 balas, contando el cargador.
- Corte (`cutPhase` y `cutClosing`, en el editor): en el mundo actual, cuando la zona de la Fase 6 empieza a cerrarse (4:40)
  ya no se reaparece. De serie, al empezar la fase 50/50. Quien pregunta es `cutReached`; lo que falta, `cutLeftMs`.
- Misma tormenta que el modo normal. El surge funciona igual; quien espera no cuenta como vivo y puede activarlo al volver,
  y también quita vida a quien está cayendo (la tormenta, no).
- El puesto se gana cuando alguien cae del todo: quien espera sigue contando (`unitsLeft` en `reloadRules.js`).
- Todas las bajas puntúan, también las repetidas al mismo rival.

Solos
- 2 vidas: eliminado a la 3ª muerte seguida sin bajas. Cada eliminación devuelve una (`solo.killLives`), con 2 como máximo
  y solo hasta el corte; la recibe quien se lleva la baja. 5 s de espera. Se vuelve a 100 m o más de la muerte; si la zona no da, en el lado
  más lejano, a 5 m del borde como mucho.
- En el corte cada vida sin gastar son 50 de escudo extra (máximo 100). No se cura, recibe el daño primero y la tormenta
  lo ignora. Quien esté esperando vuelve igualmente.

Dúos
- Sin vidas, sin escudo extra y sin Reboot Vans. Se cae derribado y se reanima como siempre.
- Rematado: 15 s, y vuelve cerca del compañero si sigue vivo. Si caen los dos, eliminados.
- Lo que hace el compañero durante la espera quita segundos, sin límite: derribar 2, eliminar 3, dúo entero 5 (además
  de los 3 de la baja), cofre 2.
- Un derribado puede rematarse; la baja es de quien le derribó.
- En el corte, quien espere queda eliminado.

## Estado y funciones

| Campo | Qué es |
|---|---|
| `match.reload` | `null` en el modo normal; `{ rules, cutPhase, off }` (`off`: ya no se reaparece) |
| `p.lives` | vidas que quedan (solos). Las de serie, en `match.reload.rules.solo.lives` |
| `p.lifeGain` | `{ at, lives }` al recuperar una vida con una baja |
| `p.extraShield` | escudo extra (0 o sin definir: no hay) |
| `p.respawn` | `null` o `{ left, total (ms), x, y, killer (id), cuts: [{ s, why, at }] }`; `why`: knock, kill, wipe, chest |
| `p.reloadCut` | `{ lives, shield, at }` cuando las vidas se convierten en escudo |
| `p.respawnedAt`, `p.reloadDeaths` | cuándo volvió por última vez, y cuántas veces ha muerto y vuelto |
| `p.gliderAt` | altura del ala; leerla siempre con `Human.gliderAt(p)`, no con `GLIDER_AT` |

**Quien espera tiene `alive = false` y no está ni en `alivePlayers` ni en `deadPlayers`.** Lo que mire solo `!p.alive`
para dar a alguien por eliminado tiene que mirar también `!p.respawn`. «Unidades» que quedan: `match.aliveTeamsUnits()`.

`Reload.canReturn(match, p)`, `waiting(match)`, `canFinishSelf(match, p)`, `finishSelf(match, p)`, `zoneIn(match, s)`
(zona segura dentro de s segundos), `spawnPoint`, `comeBack`. En `reloadRules.js`: `DEFAULT_RELOAD`, `reloadRules(ed)`,
`cutPhaseOf`, `cutTime`, `lootFor`.

El editor guarda en `data/mundo.json` → `config.reload` un objeto con la forma de `DEFAULT_RELOAD`; lo que falte sale de serie.

## Reparto

| Parte | Archivos |
|---|---|
| Bots | `js/ai/*`, y el bloque de bots de `Reload.comeBack` |
| Jugar: jugabilidad | `js/play/main.js`, `Human.js`, `controls.js`, sonidos, `jugar.html` (elegir el modo) |
| HUD y cámara | `js/play/PlayView.js`, `css/play.css` |
| Torneos | `js/main.js`, `Simulation.js`, `tournament-presets.js`, `index.html`, `js/play/tournament.js` |
| Online | `js/play/net/*` |
| Carrera | `js/career.js`, `careerFormat.js`, `circuit*.js`, `js/fast/*` |
| Editor | `editor.html`, `js/editor.js`, `css/editor.css` |
| Motor (rama base) | `js/Reload.js`, `reloadRules.js`, `Match.js`, `matchFactory.js`, `tests/*` |
