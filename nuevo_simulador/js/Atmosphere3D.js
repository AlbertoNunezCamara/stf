// Ambiente visual del visor 3D: cielo, luz del sol con sombras que siguen a la cámara,
// iluminación de entorno, niebla, post-procesado (oclusión ambiental + brillo), nubes y agua.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNormalTexture } from './SplatMaterial.js';

const SUN_ELEVATION = 36;   // (sol de media tarde: sombras más largas y luz más cálida)
const SUN_ELEVATION_OLD = 42;   // grados
const SUN_AZIMUTH = 135;    // grados
const FOG_COLOR = '#b4d6ee';
import { SEA_LEVEL } from './Terrain3D.js';

// Color grading ligero sobre la imagen final (sRGB, después del tone mapping ACES): algo más de
// contraste y saturación, sombras un poco frías, luces un poco cálidas y una viñeta suave.
const GRADE_SHADER = {
    uniforms: {
        tDiffuse: { value: null },
        uContrast: { value: 1.1 },
        uSaturation: { value: 1.16 },
        uShadowTint: { value: new THREE.Vector3(-0.018, 0.0, 0.03) },
        uHighlightTint: { value: new THREE.Vector3(0.03, 0.014, -0.02) },
        uVignette: { value: 0.18 },
    },
    vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse;
        uniform float uContrast, uSaturation, uVignette;
        uniform vec3 uShadowTint, uHighlightTint;
        varying vec2 vUv;
        void main() {
            vec4 c = texture2D(tDiffuse, vUv);
            vec3 col = (c.rgb - 0.5) * uContrast + 0.5;
            float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
            col = mix(vec3(l), col, uSaturation);
            col += uShadowTint * (1.0 - smoothstep(0.0, 0.5, l)) + uHighlightTint * smoothstep(0.5, 1.0, l);
            vec2 d = vUv - 0.5;
            col *= 1.0 - uVignette * smoothstep(0.25, 0.75, dot(d, d) * 2.0);
            gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
        }`,
};

export const QUALITIES = ['ultra', 'high', 'medium', 'low'];
const QUALITY_KEY = 'stf_gfx_quality';

export class Atmosphere {
    constructor(renderer, scene, camera) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        // Calidad gráfica guardada (la misma en el simulador, el modo Jugar y el editor); por defecto Media
        this.quality = (typeof localStorage !== 'undefined' && QUALITIES.includes(localStorage.getItem(QUALITY_KEY))) ? localStorage.getItem(QUALITY_KEY) : 'medium';
        this.time = 0;

        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.0;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.BasicShadowMap; // Modo rápido por defecto

        this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - SUN_ELEVATION), THREE.MathUtils.degToRad(SUN_AZIMUTH));
        this.initSky();
        this.initLights();
        // Niebla algo más densa: recorta objetos muy lejanos y ahorra drawcalls
        scene.fog = new THREE.FogExp2(FOG_COLOR, 0.00058);
        this.initClouds();
    }

    initSky() {
        const sky = this.sky = new Sky();
        sky.scale.setScalar(4500);
        const u = sky.material.uniforms;
        u.turbidity.value = 4;
        u.rayleigh.value = 1.2;
        u.mieCoefficient.value = 0.004;
        u.mieDirectionalG.value = 0.8;
        u.sunPosition.value.copy(this.sunDir);
        this.scene.add(sky);

        // Iluminación de entorno a partir del propio cielo (reflejos y luz ambiente realistas)
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        const envScene = new THREE.Scene();
        const envSky = new Sky();
        envSky.scale.setScalar(100);
        Object.assign(envSky.material.uniforms.turbidity, { value: 4 });
        envSky.material.uniforms.rayleigh.value = 1.2;
        envSky.material.uniforms.sunPosition.value.copy(this.sunDir);
        envScene.add(envSky);
        // Un suelo verde tenue para que el rebote de luz desde abajo no sea azul
        const ground = new THREE.Mesh(new THREE.SphereGeometry(50, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#56743a', side: THREE.BackSide }));
        envScene.add(ground);
        this.scene.environment = pmrem.fromScene(envScene, 0.02).texture;
        // (algo menos de luz de entorno: las sombras del sol se marcan más, como a media tarde)
        this.scene.environmentIntensity = 0.7;
        pmrem.dispose();
    }

    initLights() {
        const sun = this.sun = new THREE.DirectionalLight('#ffe6bf', 3.6);
        sun.castShadow = true;
        sun.shadow.mapSize.set(512, 512); // 512 por defecto para rendimiento máximo
        sun.shadow.bias = -0.0003;
        sun.shadow.normalBias = 0.4;
        sun.shadow.camera.near = 1;
        sun.shadow.camera.far = 1600;
        this.scene.add(sun, sun.target);
        // Relleno del cielo algo azulado: las sombras quedan frescas y con color, no grises
        this.hemi = new THREE.HemisphereLight('#cbe3ff', '#7a8a4f', 0.35);
        this.scene.add(this.hemi);
    }

    // Nubes "de algodón": grupos de esferas fusionadas en una sola geometría por nube
    initClouds() {
        const rand = (() => { let s = 99; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
        const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#dfe9f5', emissiveIntensity: 0.35, roughness: 1, flatShading: false });
        this.clouds = new THREE.Group();
        for (let k = 0; k < 26; k++) {
            const parts = [];
            const n = 5 + Math.floor(rand() * 5);
            for (let i = 0; i < n; i++) {
                const r = 14 + rand() * 18;
                const g = new THREE.IcosahedronGeometry(r, 2);
                g.scale(1, 0.62, 1);
                g.translate((i - n / 2) * 18 + rand() * 10, rand() * 8, (rand() - 0.5) * 26);
                parts.push(g);
            }
            const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
            // Sobre el mar, alrededor de la isla: decoran el horizonte sin tapar el mapa
            const a = rand() * Math.PI * 2, d = 650 + rand() * 700;
            mesh.position.set(Math.cos(a) * d, 200 + rand() * 120, Math.sin(a) * d);
            mesh.rotation.y = rand() * Math.PI;
            mesh.userData.speed = 2 + rand() * 3;
            this.clouds.add(mesh);
        }
        this.scene.add(this.clouds);
    }

    // Agua con olas (normales animadas), color según profundidad, espuma en la orilla y reflejo del sol
    createWater(terrainInfo) {
        const { heights, NV, HALF, waterSurf } = terrainInfo;
        const inland = waterSurf && waterSurf.inland;
        // (el editor la vuelve a crear al cambiar el relieve o el nivel del mar)
        for (const old of [this.water, this.inlandWater]) {
            if (!old) continue;
            this.scene.remove(old);
            old.geometry.dispose();
            old.material.uniforms.uDepth.value.dispose();
            old.material.dispose();
        }
        this.water = this.inlandWater = null;
        // Profundidad del agua codificada en una textura (0 = orilla, 1 = 10 m o más). Donde hay río o
        // lago de interior el mar no se ve (profundidad 0): ahí va su propia superficie (más abajo)
        const depthTexOf = (fn) => {
            const data = new Uint8Array(NV * NV);
            for (let k = 0; k < NV * NV; k++) data[k] = Math.max(0, Math.min(255, (fn(k) / 10) * 255));
            const tex = new THREE.DataTexture(data, NV, NV, THREE.RedFormat, THREE.UnsignedByteType);
            tex.minFilter = tex.magFilter = THREE.LinearFilter;
            tex.unpackAlignment = 1; // NV es impar: filas de 1 byte sin relleno
            tex.needsUpdate = true;
            return tex;
        };
        const depthTex = depthTexOf((k) => inland && inland[k] ? 0 : SEA_LEVEL - heights[k]);

        const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
            uTime: { value: 0 },
            uDepth: { value: null },
            uNormal: { value: null },
            uHalf: { value: HALF },
            uSunDir: { value: this.sunDir.clone() },
            uSunColor: { value: new THREE.Color('#fff3d6') },
            uShallow: { value: new THREE.Color('#46d6cf') },
            uDeep: { value: new THREE.Color('#0f5a9c') },
            uAbsorb: { value: new THREE.Vector3(0.55, 0.16, 0.09) }, // el rojo se absorbe antes (agua turquesa)
            uHorizon: { value: new THREE.Color('#d4e8f4') },
            uZenith: { value: new THREE.Color('#5a9fd6') },
        }]);
        uniforms.uDepth.value = depthTex;
        uniforms.uNormal.value = createNormalTexture(256, 4, 2.2);
        const mat = new THREE.ShaderMaterial({
            uniforms,
            transparent: true,
            depthWrite: false,
            fog: true,
            vertexShader: /* glsl */`
                varying vec3 vWorld;
                #include <fog_pars_vertex>
                void main() {
                    vec4 wp = modelMatrix * vec4(position, 1.0);
                    vWorld = wp.xyz;
                    vec4 mvPosition = viewMatrix * wp;
                    gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }`,
            // Agua con base física barata: dos capas de normales animadas (una textura), Fresnel de Schlick
            // (F0 = 0,02), reflejo del cielo según la dirección reflejada, brillo del sol (GGX simplificado),
            // absorción por profundidad (Beer-Lambert: se ve el fondo en la orilla) y espuma en la costa.
            fragmentShader: /* glsl */`
                uniform float uTime, uHalf;
                uniform sampler2D uDepth, uNormal;
                uniform vec3 uSunDir, uSunColor, uShallow, uDeep, uAbsorb, uHorizon, uZenith;
                varying vec3 vWorld;
                #include <fog_pars_fragment>
                void main() {
                    vec2 uv = (vWorld.xz + uHalf) / (2.0 * uHalf);
                    float depth = 1.0;
                    if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) depth = texture2D(uDepth, uv).r;
                    // Hacia el borde del mapa el mar se hace profundo poco a poco (sin "cuadrado" visible)
                    vec2 e2 = abs(uv - 0.5) * 2.0;
                    float ramp = smoothstep(0.5, 0.97, max(e2.x, e2.y));
                    depth = max(depth, ramp * smoothstep(0.1, 0.3, depth));
                    float dm = depth * 10.0; // metros
                    vec2 p = vWorld.xz;
                    float t = uTime;
                    vec3 V = normalize(cameraPosition - vWorld);
                    float dist = length(cameraPosition - vWorld);
                    // Normales: dos capas que se desplazan en direcciones distintas; se suavizan con la
                    // distancia (de lejos el detalle fino solo daría parpadeo) y en la orilla (agua quieta)
                    vec3 n1 = texture2D(uNormal, p * 0.045 + vec2(t * 0.021, t * 0.013)).xyz * 2.0 - 1.0;
                    vec3 n2 = texture2D(uNormal, vec2(p.y, -p.x) * 0.017 + vec2(-t * 0.009, t * 0.016)).xyz * 2.0 - 1.0;
                    float waves = mix(0.55, 0.12, smoothstep(60.0, 900.0, dist)) * mix(0.35, 1.0, smoothstep(0.0, 2.0, dm));
                    vec3 n = normalize(vec3((n1.x + n2.x) * waves, 1.0, (n1.y + n2.y) * waves));
                    float NdV = max(dot(n, V), 0.0);
                    float F = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
                    // Cielo reflejado: degradado horizonte -> cénit
                    vec3 R = reflect(-V, n);
                    vec3 sky = mix(uHorizon, uZenith, smoothstep(0.0, 0.55, R.y));
                    // Sol: lóbulo especular estrecho + halo suave
                    vec3 H = normalize(uSunDir + V);
                    float NdH = max(dot(n, H), 0.0);
                    float spec = pow(NdH, 600.0) * 6.0 + pow(NdH, 60.0) * 0.18;
                    // Cuerpo del agua: absorción por profundidad (rojo primero)
                    vec3 trans = exp(-uAbsorb * dm);
                    vec3 body = mix(uDeep, uShallow, trans.g) * (0.55 + 0.45 * max(uSunDir.y, 0.0));
                    vec3 col = mix(body, sky, F) + uSunColor * spec;
                    // Transparencia: se ve el fondo donde hay poca agua; transición suave con la costa
                    float alpha = clamp(1.0 - trans.b * 0.75, 0.0, 1.0);
                    alpha = max(alpha, F);
                    alpha *= smoothstep(0.0, 0.25, dm);
                    // Espuma: franja que va y viene en la orilla, rota por las propias normales
                    float shore = 1.0 - smoothstep(0.05, 0.75 + 0.3 * sin(t * 1.4 + dm * 5.0), dm);
                    float foam = shore * smoothstep(0.1, 0.45, n1.x * 0.5 + n2.y * 0.5 + 0.2);
                    col = mix(col, vec3(0.95, 0.98, 1.0), foam * 0.85);
                    alpha = max(alpha, foam * 0.85 * smoothstep(0.0, 0.12, dm));
                    gl_FragColor = vec4(col, alpha);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                    #include <fog_fragment>
                }`,
        });
        const water = this.water = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), mat);
        water.rotation.x = -Math.PI / 2;
        water.position.y = SEA_LEVEL;
        water.renderOrder = 1;
        this.scene.add(water);
        if (waterSurf) this.createInlandWater(terrainInfo, mat, depthTexOf((k) => waterSurf[k] === waterSurf[k] ? (waterSurf[k] - heights[k]) * 2.6 : 0));   // (x2,6: color de agua aunque sea poco honda)
        return water;
    }

    // Ríos y lagos de tierra adentro: una malla que sigue su superficie (con pendiente, ver
    // Terrain3D.buildWaterSurface), con el mismo material que el mar y su propia profundidad
    createInlandWater({ waterSurf, NV, HALF }, seaMat, depthTex) {
        const has = (i, j) => waterSurf[j * NV + i] === waterSurf[j * NV + i];
        const idx = new Int32Array(NV * NV).fill(-1), pos = [], tris = [];
        const step = (2 * HALF) / (NV - 1);
        const vert = (i, j) => {
            const k = j * NV + i;
            if (idx[k] < 0) { idx[k] = pos.length / 3; pos.push(-HALF + i * step, waterSurf[k], -HALF + j * step); }
            return idx[k];
        };
        for (let j = 0; j < NV - 1; j++) for (let i = 0; i < NV - 1; i++) {
            if (!has(i, j) || !has(i + 1, j) || !has(i, j + 1) || !has(i + 1, j + 1)) continue;
            const a = vert(i, j), b = vert(i + 1, j), c = vert(i, j + 1), d = vert(i + 1, j + 1);
            tris.push(a, c, b, b, c, d);
        }
        if (!tris.length) return null;
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setIndex(tris);
        geo.computeBoundingSphere();
        // Mismos uniformes que el mar (el tiempo de las olas avanza a la vez) salvo la profundidad
        const mat = new THREE.ShaderMaterial({
            uniforms: { ...seaMat.uniforms, uDepth: { value: depthTex } },
            vertexShader: seaMat.vertexShader, fragmentShader: seaMat.fragmentShader,
            transparent: true, depthWrite: false, fog: true,
        });
        const mesh = this.inlandWater = new THREE.Mesh(geo, mat);
        mesh.renderOrder = 1;
        this.scene.add(mesh);
        return mesh;
    }

    initPost(width, height) {
        // Render target con MSAA: el composer no usa el antialias del canvas, y suavizar los bordes así
        // sale mucho más barato que subir la densidad de píxeles
        const rt = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 });
        const composer = this.composer = new EffectComposer(this.renderer, rt);
        composer.addPass(new RenderPass(this.scene, this.camera));
        const ao = this.aoPass = new GTAOPass(this.scene, this.camera, width, height);
        ao.updateGtaoMaterial({ radius: 2.2, distanceExponent: 1.4, thickness: 2, scale: 1.5, samples: 8 });
        ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 8 });
        ao.blendIntensity = 1.0;
        // El AO va a media resolución (¼ de los píxeles): es un sombreado suave, apenas se nota
        const aoSetSize = ao.setSize.bind(ao);
        ao.setSize = (w, h) => aoSetSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
        ao.setSize(width, height);
        composer.addPass(ao);
        const bloom = this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.24, 0.55, 0.86);
        composer.addPass(bloom);
        composer.addPass(new OutputPass());
        composer.addPass(this.gradePass = new ShaderPass(GRADE_SHADER));
        this.applyQuality();
    }

    setQuality(q) {
        if (!QUALITIES.includes(q)) return;
        this.quality = q;
        try { localStorage.setItem(QUALITY_KEY, q); } catch { /* sin almacenamiento */ }
        this.applyQuality();
    }

    // Coste por calidad. Siempre a 1× de densidad de píxeles (1,5× costaba 2,25 veces más por píxel); los
    // bordes los suaviza el MSAA. El AO es lo más caro con diferencia (vuelve a dibujar toda la escena
    // para sacar las normales), por eso solo va en Ultra.
    //  - Ultra: MSAA 4×, AO (a media resolución) + bloom, sombras 4096 suavizadas
    //  - Alta:  MSAA 4×, AO (a media resolución) + bloom, sombras 2048 suavizadas
    //  - Media: MSAA 2×, bloom y color, sombras 1024 filtradas (PCF)
    //  - Baja:  antialias del canvas, sin posprocesado, sombras 512 (MÁXIMO RENDIMIENTO)
    applyQuality() {
        if (!this.composer) return;
        this.aoPass.enabled = this.quality === 'ultra' || this.quality === 'high';
        this.bloomPass.enabled = this.quality !== 'low';
        const samples = this.quality === 'ultra' ? 4 : this.quality === 'high' ? 4 : this.quality === 'medium' ? 2 : 0;
        for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
            if (t.samples !== Math.max(1, samples)) { t.samples = Math.max(1, samples); t.dispose(); }
        }
        const dpr = 1;
        if (this.renderer.getPixelRatio() !== dpr) {
            this.renderer.setPixelRatio(dpr);
            const s = this.renderer.getSize(new THREE.Vector2());
            this.resize(s.x, s.y);
        }
        const mapSize = this.quality === 'ultra' ? 4096 : this.quality === 'high' ? 2048 : this.quality === 'medium' ? 1024 : 512;
        this.sun.shadow.mapSize.setScalar(mapSize);
        // Tipo de sombras: Básicas (rápidas) en Baja/Media; suavizadas en Alta/Ultra
        const needsSoft = this.quality === 'high' || this.quality === 'ultra';
        const newType = needsSoft ? THREE.PCFSoftShadowMap : this.quality === 'medium' ? THREE.PCFShadowMap : THREE.BasicShadowMap;
        if (this.renderer.shadowMap.type !== newType) {
            this.renderer.shadowMap.type = newType;
        }
        if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }

    resize(w, h) {
        if (this.composer) {
            this.composer.setPixelRatio(this.renderer.getPixelRatio());
            this.composer.setSize(w, h);
        }
    }

    // Las sombras se calculan solo alrededor de lo que se mira: así son nítidas de cerca
    update(dt, focus) {
        this.time += dt;
        if (this.water) this.water.material.uniforms.uTime.value = this.time;
        this.clouds.children.forEach(c => {
            c.position.x += c.userData.speed * dt;
            if (c.position.x > 1400) c.position.x = -1400;
            // Ocultar las que quedan pegadas a la cámara (atravesarlas tapa toda la vista)
            c.visible = c.position.distanceTo(this.camera.position) > 220;
        });
        const camDist = this.camera.position.distanceTo(focus);
        // Hasta 320 m: de más lejos las sombras apenas se distinguen y la pasada dibujaría casi todo el mapa
        const size = THREE.MathUtils.clamp(camDist * 1.3, 70, 320);
        const sc = this.sun.shadow.camera;
        if (Math.abs(sc.right - size) > size * 0.15) {
            sc.left = sc.bottom = -size; sc.right = sc.top = size;
            sc.updateProjectionMatrix();
        }
        // Encajar en la rejilla de texels de la sombra evita que tiemble al mover la cámara
        const texel = (2 * size) / this.sun.shadow.mapSize.x;
        const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
        this.sun.target.position.set(fx, focus.y, fz);
        this.sun.position.set(fx, focus.y, fz).addScaledVector(this.sunDir, 700);
    }

    render() {
        if (this.composer && this.quality !== 'low') this.composer.render();
        else this.renderer.render(this.scene, this.camera);
    }
}
