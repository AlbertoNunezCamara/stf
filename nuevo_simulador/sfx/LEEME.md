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
| 02_rifle_lejos | (sin usar: cada arma suena igual de cerca que de lejos, solo cambia el volumen) |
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
| 36_puerta_abrir (y _b) / 37_puerta_cerrar (y _b) | puertas de los edificios, tuyas o de quien esté cerca |
| 38_ala_aleteo_loop | tela del ala mientras planeas |
| 39_ala_abrir (y _b) / 42_ala_guardar | alas delta |
| 40_paraguas_abrir / 43_paraguas_cerrar | paraguas |
| 41_nube_abrir | la nube de Nimbo |
| 44_ala_rival / 45_aterrizar_rival | un rival abre el ala lejos / aterriza cerca |
| 46_editar_marcar / 47_editar_confirmar / 48_editar_restablecer | editar tus piezas |
| 49_editar_rival | (sin usar: sonaba a tuercas; un rival que edita suena ahora con `impactWood_light` de Kenney) |
| 50_bala_roza (y _b) | bala de un rival que te pasa rozando |
| 51_escudo_rival_roto / 52_rival_derribado | rompes el escudo de un rival / lo derribas en dúos |
| 53_cura_lista | termina tu cura |
| 54_latido_loop | te quedan 40 o menos entre vida y escudo |
| 55_tormenta_golpe | cada golpe de la tormenta |
| 56_soltar_objeto / 57_coger_municion / 58_cambiar_material | soltar, munición y material |
| 62_pistola (y _b) / 63_pistola_grave | Pistola Carpetazo: disparo / golpe grave que se suma en la última bala del cargador |
| 61_recarga_pistola | recarga de la Pistola Carpetazo (2,2 s) |

Los `_loop` están generados para repetirse sin corte.
