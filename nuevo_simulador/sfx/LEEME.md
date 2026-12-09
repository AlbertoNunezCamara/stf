# Sonidos del juego

Se cargan en `js/play/Sound.js` (si alguno no carga, suena la versión sintetizada).

## `kenney/` — packs de Kenney (kenney.nl), licencia CC0 (ver `License.txt` de cada pack)

- `impact-sounds/`: pasos por suelo (`footstep_grass/concrete/wood/snow/carpet`), golpes de madera,
  metal, cristal, picar (`impactMining`), puñetazos y golpes blandos.
- `rpg-audio/`: puertas, crujidos, clics metálicos (cambiar arma/recargar), tela y cuero (coger objetos).
- `sci-fi-sounds/`: explosiones, campo de fuerza (tormenta/surge), motores (autobús), propulsores.
- `ui-audio/`: clics, interruptores y hover para los menús.

Cada sonido tiene varias variantes (`_000`…`_004`): elegir una al azar y variar un poco el tono.

## `ia/` — generados con ElevenLabs Sound Effects (plan gratuito: uso no comercial, citar a ElevenLabs)

| Archivo | Uso |
|---|---|
| 01_rifle | disparo de rifle cerca |
| 02_rifle_lejos | disparo de rifle lejano |
| 03_escopeta | disparo de escopeta |
| 04_recarga_rifle / 05_recarga_escopeta | recargas |
| 06_sin_balas | disparar sin munición |
| 07_venda / 08_pocion_escudo / 09_escudo_roto | curas y escudo |
| 10_impacto / 11_impacto_cabeza / 12_baja | marcadores de impacto y eliminación |
| 13_abrir_cofre / 14_cofre_zumbido_loop | cofres |
| 15_viento_caida_loop / 16_abrir_planeador / 17_aterrizaje | caída desde el autobús |
| 18_viento_ambiente_loop / 19_rio_loop / 20_tormenta_loop | ambientes en bucle |
| 21_chapoteo | andar por el agua |
| 22_bocina / 23_cuenta_atras | autobús: llega a la isla / empieza la partida |
| 24_victoria / 25_derrota | final de la partida |
| 26_bala_pared | tus balas dan en una pared o en el suelo |
| 27_derribado / 28_reanimar | quedar derribado / reanimar |
| 29_escudo_golpe | te dan en el escudo (sin romperlo) |
| 30_salto / 31_deslizar | movimiento |
| 32_surge_rayo | descarga del storm surge |
| 33_entrar_tormenta / 34_salir_tormenta | cruzar el borde de la tormenta |

Los `_loop` están generados para repetirse sin corte.
