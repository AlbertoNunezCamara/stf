// Contador de FPS y recorte por distancia de piezas pequeñas, enganchados a scene.onBeforeRender
// (no hace falta tocar el bucle de render del visor).
//  - FPS: cuenta los fotogramas de pantalla en los que se ha renderizado la escena al menos una vez
//    (el posprocesado llama a render varias veces por fotograma) y muestra FPS y ms por fotograma en
//    una etiqueta dentro del contenedor del visor (se oculta con él).
//  - Recorte: los objetos con userData.cullDist se ocultan cuando la cámara está más lejos que esa
//    distancia del centro de su bounding sphere (antes de la pasada de sombras, así que tampoco la pagan).

import { InstanceCull } from './InstanceCull.js';

let tick = 0;
(function loop() { tick++; requestAnimationFrame(loop); })();

export function installRenderHooks(scene) {
    const culled = [], cull = scene.userData.cull = new InstanceCull(scene);
    scene.traverse(o => { if (o.userData && o.userData.cullDist) culled.push(o); });

    let label = null, lastTick = -1, frames = 0, t0 = performance.now(), lastFrame = 0, msSum = 0;
    const prev = scene.onBeforeRender;
    const v = { x: 0, y: 0, z: 0 };
    scene.onBeforeRender = function (renderer, sc, camera, ...rest) {
        if (prev) prev.call(this, renderer, sc, camera, ...rest);
        cull.update(camera);   // piezas de los pueblos: solo las que se ven (InstanceCull.js)
        if (tick === lastTick) return; // otra pasada del mismo fotograma
        lastTick = tick;

        // Recorte por distancia
        const p = camera.position;
        for (const o of culled) {
            const s = o.boundingSphere;
            if (!s) { o.visible = true; continue; }
            v.x = s.center.x - p.x; v.y = s.center.y - p.y; v.z = s.center.z - p.z;
            const d = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z) - s.radius;
            o.visible = d < o.userData.cullDist;
        }

        // FPS
        const now = performance.now();
        if (lastFrame) msSum += now - lastFrame;
        lastFrame = now;
        frames++;
        if (!label || !label.isConnected) {
            const host = renderer.domElement.parentElement;
            if (!host) return;
            label = document.createElement('div');
            label.style.cssText = 'position:absolute;left:10px;bottom:10px;z-index:20;padding:4px 8px;border-radius:6px;' +
                'background:rgba(15,23,42,0.75);color:#a3e635;font:600 12px/1.2 ui-monospace,Consolas,monospace;pointer-events:none;';
            label.textContent = '-- FPS';
            host.appendChild(label);
        }
        if (now - t0 >= 500) {
            const fps = frames * 1000 / (now - t0), ms = msSum / Math.max(1, frames);
            label.textContent = `${Math.round(fps)} FPS · ${ms.toFixed(1)} ms`;
            label.style.color = fps >= 55 ? '#a3e635' : fps >= 30 ? '#facc15' : '#f87171';
            frames = 0; msSum = 0; t0 = now;
        }
    };
}
