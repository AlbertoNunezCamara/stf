# FN Simulator Pro (STF V2.2)

Simulador de torneos competitivos estilo Fortnite. Genera una pool de jugadores con
atributos de habilidad, los mete en partidas simuladas (tormenta, loot, combate por IA)
y calcula clasificaciones de torneo con distintos formatos de puntuación — todo en el
navegador, 100% local (`localStorage`), sin ningún backend ni servicio externo.

La app vive en [`nuevo_simulador/`](nuevo_simulador). El resto de la raíz del repo son
scripts de utilidad para generar datos del mapa (ver [Scripts de utilidad](#scripts-de-utilidad)).

## Cómo ejecutarlo

Es una web estática (HTML + JS con módulos ES, sin build). Solo hace falta servirla con
cualquier servidor HTTP (no puede abrirse con `file://` porque usa `<script type="module">`):

```bash
npx http-server nuevo_simulador -p 8080 -c-1
```

o con Python:

```bash
python -m http.server 8080 --directory nuevo_simulador
```

Y abrir `http://localhost:8080`.

## Estructura del proyecto

```
nuevo_simulador/
├── index.html            Menú principal + toda la UI (modales, paneles) del modo Torneo
├── clasificacion.html     Vista de clasificación standalone
├── css/style.css          Estilos (tema oscuro/claro)
├── js/
│   ├── constants_utils.js Mapa, spots, rareza de loot, armas/objetos, roster inicial
│   ├── Player.js          Jugador "global" del torneo (stats acumuladas entre partidas)
│   ├── MatchPlayer.js     Jugador dentro de una partida concreta (IA, inventario, combate)
│   ├── Match.js           Una partida: fases de tormenta, loot, muertes, resultado
│   ├── Simulation.js      Motor del torneo: cola de jugadores, crea partidas, detecta fin
│   ├── main.js            UI del modo Torneo, orquesta Simulation, guardado/continuar
│   ├── career.js          Modo Carrera completo (calendario, eventos, Power Ranking)
│   ├── tournament-presets.js  Formatos de evento predefinidos (Cash Cup, FNCS, DreamHack…)
│   ├── menu.js            Menú principal, gestión de jugadores, "Continuar Torneo/Carrera"
│   └── localdb.js         Roster de jugadores persistido en localStorage
└── img/                   Assets (mapa, armas, consumibles, logos de torneos)
```

## Los dos modos de juego

### 🏆 Torneo (suelto)

Un torneo de un solo evento, configurado a mano:

- **Nuevo Torneo**: elige uno de los formatos predefinidos de `tournament-presets.js`
  (Cash Cup, rondas de FNCS, DreamHack…) y selecciona los jugadores.
- **Personalizar Torneo**: control total — nº de jugadores por partida (16/20), nº máximo
  de partidas, tiempo máximo, sistema de puntuación (pts/kill y pts por posición, con
  plantillas rápidas "Estándar/Solo Win/Survival"), **Modo Reboot** (el lobby se reduce en
  1 jugador por cada partida ya jugada, y llegar a 1000 pts saca al jugador del torneo) y
  el **Corte** (ver más abajo).
- Durante la simulación en vivo se puede: pausar/reanudar, parar o reanudar el cronómetro,
  cambiar la configuración (puntuación, spots, corte) en caliente desde **⚙️ Ajustes**, y
  abrir cualquier partida activa para ver el mapa en tiempo real, el inventario y la salud
  de cada jugador.
- **Continuar Torneo**: el torneo en curso se auto-guarda en `localStorage` cada pocos
  segundos, así que si se recarga la página (o se cierra por error) se puede retomar desde
  el menú principal sin perder puntos, kills ni historial. Los jugadores que estuvieran a
  mitad de una partida simplemente vuelven a la cola al continuar (esa partida concreta no
  cuenta), la simulación crea partidas nuevas con normalidad.

### 🛣️ Carrera (modo historia)

Una temporada completa simulada día a día, inspirada en el calendario real de FNCS:

- Genera un calendario de temporada (Evaluation Cup, Cash Cups, 3 semanas de clasificación
  FNCS, semifinales con brackets Upper/Lower, LCQ, Grand Finals, y DreamHack) con fechas
  reales y clasificación automática entre rondas (quién pasa de una fase a la siguiente).
- Se puede avanzar día a día (animación de calendario) o saltar directo al próximo evento.
- Cada evento se puede jugar **en directo** (simulación completa con partidas visuales) o
  con **Simulación Rápida** (resuelve el evento entero en segundos, mostrando un resumen).
- Cada jugador acumula **Power Ranking (PR)** según su resultado en cada evento (multiplicado
  por la importancia del evento); hay una clasificación PR de la temporada.
- Al terminar la temporada se archivan los resultados y empieza la siguiente automáticamente.
- **Continuar Carrera**: igual que el torneo, la carrera se auto-guarda en `localStorage` en
  cada punto seguro (nunca a mitad de un evento en directo) y se puede retomar desde el menú.

### 👥 Jugadores

Gestión del roster: crear, editar, eliminar e importar en bloque (formato
`Nombre, Micro, Macro, Sens, Spot` por línea). Cada jugador tiene tres atributos (0-100):
**Micro Game** (mecánica/aim), **Macro Game** (rotaciones/decisiones, también da
consistencia — reduce la aleatoriedad de su rendimiento) y **Game Sense** (visión/lectura
de partida), más un **spot** de drop preferido en el mapa. Se guardan en `localStorage`
(`js/localdb.js`); la primera vez se siembra con el roster de ejemplo de
`constants_utils.js` (más de 120 jugadores).

## Motor de simulación

Cada partida (`Match.js`) simula una BR completa en un mapa 100×100 con relieve real
(`constants_utils.js` + `maparelieve.png`, generado con `alturas.py`):

1. **Bus/salto**: los jugadores saltan hacia su spot preferido.
2. **Loot**: cofres y loot de suelo con rareza (Común → Legendario) según `CHEST_CHANCES`;
   cada jugador (`MatchPlayer.js`) decide con IA a qué loot ir, cuándo pelear o huir y a
   quién atacar, en función de sus tres atributos y de su salud/escudo/inventario.
3. **Tormenta**: fases de aviso ("WAITING") y cierre ("CLOSING") que van reduciendo la zona
   seguridad (`STORM_CONFIG`), con un límite de jugadores "Storm Surge" (máximo de
   supervivientes permitidos) que fuerza combates si se supera.
4. **Resolución**: se registran kills, colocación final y tiempo de vida de cada jugador;
   esos resultados alimentan las estadísticas globales (`Player.js`) usadas por
   `Simulation.js` para la clasificación del torneo.

`Simulation.js` es el orquestador: mantiene una cola de jugadores pendientes, crea partidas
nuevas en cuanto hay suficientes en cola (con una cuenta atrás de 15s si el torneo entero
cabe en un solo lobby), reparte los puntos según el sistema de puntuación configurado y
detecta cuándo el torneo ha terminado (todos agotaron sus partidas o se acabó el tiempo).

## Corte (cutoff)

Sección "CORTE" (columna derecha, en vivo) y línea de corte en la Clasificación General
Extendida — marca en tiempo real qué puntuación hace falta para entrar en el TOP configurado.
*(Ver más detalle y el plan de mejora de esta sección en [`actualizacion.txt`](actualizacion.txt).)*

## Persistencia de datos

Todo vive en `localStorage` del navegador — no hay backend ni servicio externo:

- `stf_jugadores`: el roster de jugadores (`js/localdb.js`).
- `stf_theme`: tema claro/oscuro.
- `stf_last_tournament` / `stf_last_career`: auto-guardado del torneo/carrera en curso,
  usados por los botones "Continuar Torneo" / "Continuar Carrera" del menú principal.

Al ser `localStorage`, todo esto vive solo en este navegador/dispositivo — no se sincroniza
entre equipos ni sobrevive a borrar los datos del sitio.

## Scripts de utilidad (raíz del repo)

Estos scripts no forman parte de la app en sí, son herramientas puntuales usadas durante el
desarrollo:

- `alturas.py`: convierte `maparelieve.png` (mapa de alturas en colores) en la matriz
  `RELIEVE_MAPA` que usa `constants_utils.js` para el relieve del mapa.
- `clean_imports.py`: script de migración usado en su día para revisar los imports/exports
  entre los módulos JS.

## Estado / roadmap

Ver [`actualizacion.txt`](actualizacion.txt) para la lista de mejoras pendientes/planeadas.
