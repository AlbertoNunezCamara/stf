# Las skins del juego

`skins.json` es la lista de todas las skins. **Lo que no esté en ella no aparece en el juego**, y lo que está se
oculta con `"visible": false` (también un estilo suelto). Los personajes propios (Brasa, Marejada…) no llevan
`file` porque se hacen por código; los demás necesitan su `.glb` en esta carpeta.

**Desde Blender, automático:** arrastra el `.blend` encima de `herramientas/blend_a_glb.bat` y escribe el autor y la
licencia (se guardan en `credit`). Crea aquí el `.glb` con un nombre válido y añade su línea. Si repites la misma, solo
cambia el `.glb`. En blanco, no entra en el juego: deja el `.glb` al lado del `.blend`.

**A mano:**

1. Copia aquí el `.glb` (nombre sin espacios ni acentos; mejor si pesa menos de 5 MB).
2. Añade su línea a `skins.json`:

   ```json
   [
     { "id": "mi_skin", "name": "Mi skin", "visible": true, "file": "mi_skin.glb" },
     { "id": "otra", "name": "Otra skin", "visible": false, "file": "otra.glb" }
   ]
   ```

   - `id`: letras, números, `-` o `_`. No lo cambies después: es lo que recuerda quien la ha elegido.
   - `name`: lo que se lee en el selector.
   - `visible`: `true` sale en el juego (para elegirla y en los bots), `false` no (si no lo pones, sale). Sin comillas.
   - `file`: el archivo de esta carpeta.
3. Si tiene varios estilos, añádelos a su línea. Cada estilo es otro `.glb`, o el mismo con otras
   texturas de color (el nombre del material, tal como sale en Blender, y la imagen):

   ```json
   { "id": "mi_skin", "name": "Mi skin", "file": "mi_skin.glb", "styleName": "Clásico",
     "styles": [
       { "id": "noche", "name": "Noche", "file": "mi_skin_noche.glb" },
       { "id": "rojo", "name": "Rojo", "textures": { "Cuerpo": "cuerpo_rojo.png" } }
     ] }
   ```
4. Pruébala en local (editor → Skins) y sube los dos archivos a GitHub.

Requisitos: esqueleto humanoide (vale el de Mixamo) y texturas dentro del `.glb`. Entre 10.000 y 20.000
triángulos y texturas de 1024 van bien. Un casco o unas gafas pueden ir aparte, con su propio
esqueleto: el juego los sujeta a la cabeza.

Publica solo modelos hechos por ti o con una licencia que lo permita (CC0, o CC-BY citando al autor en
esta misma carpeta). Nada sacado de otros juegos.
