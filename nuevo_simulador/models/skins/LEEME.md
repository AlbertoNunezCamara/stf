# Skins publicadas con el juego

Las skins de esta carpeta las ve todo el que abra la página, sin subir nada en el editor.

1. Copia aquí el `.glb` (nombre sin espacios ni acentos; mejor si pesa menos de 5 MB).
2. Añade su línea a `skins.json`:

   ```json
   [
     { "id": "mi_skin", "name": "Mi skin", "file": "mi_skin.glb" },
     { "id": "otra", "name": "Otra skin", "file": "otra.glb" }
   ]
   ```

   - `id`: letras, números, `-` o `_`. No lo cambies después: es lo que recuerda quien la ha elegido.
   - `name`: lo que se lee en el selector.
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
triángulos y texturas de 1024 van bien.

Publica solo modelos hechos por ti o con una licencia que lo permita (CC0, o CC-BY citando al autor en
esta misma carpeta). Nada sacado de otros juegos.
