// Ambiente visual del visor 3D: cielo, luz del sol con sombras que siguen a la cámara,
// iluminación de entorno, niebla, post-procesado (oclusión ambiental + brillo), nubes y agua.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createNormalTexture } from './SplatMaterial.js';
import { FinalPass, bloomOnly } from './FinalPass.js';
import { ShadowCache } from './ShadowCache.js';

// Horas del día. el / az: altura del sol y de dónde viene (grados; 90 = este, 270 = oeste). El cielo va de zenith a
// horizon; fog es el color con el que se funde lo lejano; cTop / cLow, las nubes por el lado del sol y por debajo.
// Ninguna es de noche: siempre hay que ver bien al rival. 'mediodia' es la del editor y la foto del mapa.
export const TIMES = {
    mediodia: { el: 44, az: 135, zenith: '#1478e0', mid: '#4db4fa', horizon: '#c4ecff', sun: '#fff2c4', fog: '#a9dcff', light: '#fff0cc', power: 4.4,
        sky: '#cfe2ff', ground: '#b5b894', fill: 1.05, cTop: '#ffffff', cLow: '#9fcdf5', glow: 1, shade: [-0.01, 0.004, 0.022], lit: [0.018, 0.01, -0.012] },
    manana: { el: 28, az: 98, zenith: '#2583e6', mid: '#74c6fb', horizon: '#ffeccf', sun: '#ffe9b8', fog: '#cfe7f2', light: '#ffe6bd', power: 4.4,
        sky: '#d3e4ff', ground: '#c4b894', fill: 1.2, cTop: '#fffaf0', cLow: '#b4cdf0', glow: 1.5, shade: [-0.008, 0.006, 0.026], lit: [0.02, 0.012, -0.008] },
    tarde: { el: 29, az: 236, zenith: '#1b70d2', mid: '#63b2f0', horizon: '#ffe0a3', sun: '#ffd98f', fog: '#e3dfc9', light: '#ffd79a', power: 4.7,
        sky: '#cddcff', ground: '#c9b186', fill: 1.2, cTop: '#fff4dc', cLow: '#b9bfe2', glow: 1.9, shade: [-0.006, 0.0, 0.026], lit: [0.03, 0.014, -0.022] },
    atardecer: { el: 19, az: 262, zenith: '#3f63c9', mid: '#a58fdc', horizon: '#ffb681', sun: '#ffbd6b', fog: '#efc3a8', light: '#ffc088', power: 4.6,
        sky: '#d2caf7', ground: '#c09f8a', fill: 1.45, cTop: '#ffdcc2', cLow: '#a48dcb', glow: 2.6, shade: [0.004, -0.004, 0.034], lit: [0.034, 0.008, -0.018] },
};
const TURNS = ['mediodia', 'manana', 'tarde', 'mediodia', 'atardecer', 'manana', 'tarde'];   // (el mediodía sale algo más que el atardecer)
// La hora de una partida: sale del recorrido del autobús, que ya es igual para todos (también online) y no cambia
export function timeOf(match) {
    const b = match && match.bus;
    if (!b || typeof b.startX !== 'number') return null;
    const r = (v) => Math.round(v * 1000) / 1000;   // (como viaja por la red: Sync.js redondea a 3 decimales)
    const x = Math.sin(r(b.startX) * 12.9898 + r(b.startY) * 78.233 + r(b.endX) * 37.719 + r(b.endY) * 4.581) * 43758.5453;
    return TURNS[Math.floor((x - Math.floor(x)) * TURNS.length)];
}

// Tono final "neutro" (Khronos PBR Neutral) en vez de ACES: respeta el color de cada cosa y solo comprime
// lo muy brillante, así los colores salen vivos y las paredes claras no se queman. Three.js r160 no lo
// trae: ocupa el sitio de ACES en el trozo de shader que usan todos los materiales y la pasada final.
{
    const c = THREE.ShaderChunk.tonemapping_pars_fragment, i = c.indexOf('vec3 ACESFilmicToneMapping'), j = c.indexOf('\n}', i) + 2;
    if (i >= 0 && j > i) THREE.ShaderChunk.tonemapping_pars_fragment = c.slice(0, i) + /* glsl */`vec3 ACESFilmicToneMapping( vec3 color ) {
    const float start = 0.72, desat = 0.12;
    color *= toneMappingExposure;
    color = max( mix( vec3( dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ) ), color, 1.07 ), vec3( 0.0 ) );   // (colores algo más vivos, en todas las calidades)
    float x = min( color.r, min( color.g, color.b ) );
    color -= x < 0.08 ? x - 6.25 * x * x : 0.04;
    float peak = max( color.r, max( color.g, color.b ) );
    if ( peak < start ) return max( color, vec3( 0.0 ) );
    float d = 1.0 - start, np = 1.0 - d * d / ( peak + d - start );
    color *= np / peak;
    return saturate( mix( color, vec3( np ), 1.0 - 1.0 / ( desat * ( peak - np ) + 1.0 ) ) );
}` + c.slice(j);
}
import { SEA_LEVEL } from './Terrain3D.js';

// Sombras de borde ancho y suave: con shadow.radius > 1.5, media de 5 x 5 texels en vez de 3 x 3 (Alta y Ultra)
{
    const mark = '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )', c = THREE.ShaderChunk.shadowmap_pars_fragment;
    if (c.includes(mark)) THREE.ShaderChunk.shadowmap_pars_fragment = c.replace(mark, mark + /* glsl */`
            if ( shadowRadius > 1.5 ) {
                vec2 ts = vec2( 1.0 ) / shadowMapSize, ff = fract( shadowCoord.xy * shadowMapSize + 0.5 ), base = shadowCoord.xy - ff * ts;
                float sum = 0.0;
                for ( int j = -2; j <= 3; j ++ ) {
                    float wy = j == -2 ? 1.0 - ff.y : j == 3 ? ff.y : 1.0;
                    for ( int i = -2; i <= 3; i ++ ) {
                        float wx = i == -2 ? 1.0 - ff.x : i == 3 ? ff.x : 1.0;
                        sum += wx * wy * texture2DCompare( shadowMap, base + vec2( float( i ), float( j ) ) * ts, shadowCoord.z );
                    }
                }
                return sum / 25.0;
            }`);
}

// Ruido suave que se repite sin costura (4 octavas), para las nubes pintadas del cielo
let noiseTex = null;
function cloudNoise() {
    if (noiseTex) return noiseTex;
    const N = 256, out = new Float32Array(N * N), data = new Uint8Array(N * N * 4);
    let sd = 4177; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647, sm = (t) => t * t * (3 - 2 * t);
    for (let o = 0, cells = 5, amp = 0.5; o < 4; o++, cells *= 2, amp *= 0.5) {
        const g = Float32Array.from({ length: cells * cells }, rnd);
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            const x = i / N * cells, y = j / N * cells, x0 = Math.floor(x), y0 = Math.floor(y), fx = sm(x - x0), fy = sm(y - y0);
            const at = (a, b) => g[(b % cells) * cells + a % cells];
            out[j * N + i] += amp * ((at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy);
        }
    }
    for (let k = 0; k < N * N; k++) { data[k * 4] = Math.min(255, out[k] / 0.9375 * 255); data[k * 4 + 3] = 255; }
    noiseTex = new THREE.DataTexture(data, N, N);
    noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
    noiseTex.magFilter = THREE.LinearFilter; noiseTex.minFilter = THREE.LinearMipmapLinearFilter; noiseTex.generateMipmaps = true;
    noiseTex.needsUpdate = true;
    return noiseTex;
}

// Color grading ligero sobre la imagen final (sRGB, después del tone mapping): algo más de
// contraste y saturación, sombras un poco frías, luces un poco cálidas y una viñeta suave.
const GRADE_SHADER = {
    uniforms: {
        uContrast: { value: 1.06 },
        uSaturation: { value: 1.12 },
        uVibrance: { value: 0.16 },
        uShadowTint: { value: new THREE.Vector3(-0.01, 0.004, 0.022) },
        uHighlightTint: { value: new THREE.Vector3(0.018, 0.01, -0.012) },
        uVignette: { value: 0.07 },
    },
    glsl: /* glsl */`
        uniform float uContrast, uSaturation, uVibrance, uVignette;
        uniform vec3 uShadowTint, uHighlightTint;
        vec4 stfGrade(vec4 c, vec2 uv) {
            vec3 col = (c.rgb - 0.5) * uContrast + 0.5;
            float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
            // (lo apagado se aviva más que lo que ya tiene color, para no quemar el césped ni el agua)
            float chroma = max(col.r, max(col.g, col.b)) - min(col.r, min(col.g, col.b));
            col = mix(vec3(l), col, uSaturation + uVibrance * (1.0 - smoothstep(0.0, 0.55, chroma)));
            col += uShadowTint * (1.0 - smoothstep(0.0, 0.5, l)) + uHighlightTint * smoothstep(0.5, 1.0, l);
            vec2 d = uv - 0.5;
            col *= 1.0 - uVignette * smoothstep(0.25, 0.75, dot(d, d) * 2.0);
            return vec4(clamp(col, 0.0, 1.0), c.a);
        }`,
};

export const QUALITIES = ['ultra', 'high', 'medium', 'low'];
const QUALITY_KEY = 'stf_gfx_quality';
const savedQuality = () => { try { const q = localStorage.getItem(QUALITY_KEY); return QUALITIES.includes(q) ? q : null; } catch { return null; } };
// ¿El lienzo con antialias propio? Solo en Baja: en las demás el suavizado va en la escena (MSAA del composer) y al lienzo
// solo llega un dibujo a pantalla completa, que con antialias costaba el cuádruple de memoria para nada
export const canvasAA = () => savedQuality() === 'low';
// Margen del cuadro de sombras: se queda quieto mientras lo que se mira no se salga de él, y así vale lo ya dibujado
// (ShadowCache.js). El mapa crece lo mismo, para que las sombras sean igual de nítidas
const SHADOW_PAD = 0.12;
const _sx = new THREE.Vector3(), _sy = new THREE.Vector3(), _sd = new THREE.Vector3();

export class Atmosphere {
    constructor(renderer, scene, camera) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        // Calidad gráfica guardada (la misma en el simulador, el modo Jugar y el editor); por defecto Media
        this.quality = savedQuality() || 'medium';
        this.time = 0;

        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.0;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.BasicShadowMap; // Modo rápido por defecto

        this.sunDir = new THREE.Vector3(0, 1, 0);
        this.envs = {};
        this.initSky();
        this.initLights();
        // Niebla algo más densa: recorta objetos muy lejanos y ahorra drawcalls
        scene.fog = new THREE.FogExp2(TIMES.mediodia.fog, 0.0006);
        this.initClouds();
        this.setTime('mediodia');
    }

    // Pone la hora del día (TIMES): sol, cielo, nubes, niebla, agua, luz de relleno y tono final
    setTime(name) {
        const T = TIMES[name];
        if (!T || name === this.timeName) return;
        this.timeName = name;
        this.sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - T.el), THREE.MathUtils.degToRad(T.az));
        this.tintSky(this.sky, T);
        this.sun.color.set(T.light); this.sun.intensity = T.power;
        this.hemi.color.set(T.sky); this.hemi.groundColor.set(T.ground); this.hemi.intensity = T.fill;
        this.scene.fog?.color.set(T.fog);
        const c = this.cloudMat.uniforms;
        c.uTop.value.set(T.cTop); c.uLow.value.set(T.cLow); c.uSunDir.value.copy(this.sunDir);
        this.scene.environment = this.envs[name] || (this.envs[name] = this.makeEnv(T));
        this.tintWater();
        this.tintGrade();
    }

    tintWater() {
        const T = TIMES[this.timeName], u = this.water && this.water.material.uniforms;
        if (!u) return;
        u.uSunDir.value.copy(this.sunDir); u.uSunColor.value.set(T.sun);
        u.uHorizon.value.set(T.fog); u.uZenith.value.set(T.mid).lerp(new THREE.Color(T.zenith), 0.3);
    }

    tintGrade() {
        const T = TIMES[this.timeName], u = this.gradePass && this.gradePass.uniforms;
        if (u) { u.uShadowTint.value.fromArray(T.shade); u.uHighlightTint.value.fromArray(T.lit); }
    }

    // Bóveda con degradado y nubes pintadas (dim: brillo; la de la luz de entorno va más floja, para que haya sombra)
    makeSky(radius, dim = 1, clouds = 1) {
        const mat = new THREE.ShaderMaterial({
            uniforms: {
                uZenith: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSun: { value: new THREE.Color() },
                uTop: { value: new THREE.Color() }, uLow: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
                uDim: { value: dim }, uGlow: { value: 1 }, uClouds: { value: clouds }, uTime: { value: 0 }, uNoise: { value: clouds ? cloudNoise() : null },
            },
            side: THREE.BackSide, depthWrite: false, fog: false,
            vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: /* glsl */`
                uniform vec3 uZenith, uMid, uHorizon, uSun, uSunDir, uTop, uLow;
                uniform float uDim, uGlow, uClouds, uTime;
                uniform sampler2D uNoise;
                varying vec3 vDir;
                float puff(vec2 p) {
                    float n = texture2D(uNoise, p + uTime * vec2(0.0011, 0.0004)).r;
                    return n * 0.72 + texture2D(uNoise, p * 2.7 + vec2(0.31, 0.17) + uTime * vec2(0.0019, 0.0009)).r * 0.28;
                }
                void main() {
                    vec3 d = normalize(vDir);
                    float h = max(d.y, 0.0), s = max(dot(d, uSunDir), 0.0);
                    vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.26, h));
                    c = mix(c, uZenith, smoothstep(0.18, 0.85, h));
                    c += uSun * (pow(s, 7.0) * 0.12 * uGlow + pow(s, 90.0) * 0.35);  // resplandor
                    c = mix(c, uSun * 1.6, smoothstep(0.9989, 0.9995, s));            // disco
                    if (uClouds > 0.0 && d.y > 0.03) {
                        // Nubes de dibujo: borde definido, claras por el lado del sol y con color por debajo
                        vec2 p = d.xz / (d.y + 0.22) * 0.16;
                        float n = puff(p), toSun = puff(p + normalize(uSunDir.xz + 1e-4) * 0.012);
                        float a = smoothstep(0.535, 0.60, n) * smoothstep(0.05, 0.22, d.y) * uClouds;
                        float lit = clamp(0.62 + (n - toSun) * 9.0 - (n - 0.6) * 1.6, 0.0, 1.0);
                        vec3 cc = mix(uLow, uTop, smoothstep(0.2, 0.75, lit)) + uSun * pow(s, 12.0) * 0.2;
                        c = mix(c, cc, a * 0.88);
                    }
                    gl_FragColor = vec4(c * uDim, 1.0);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`,
        });
        return new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 24), mat);
    }

    // soft: cuánto se apaga el color (para la luz de entorno)
    tintSky(mesh, T, soft = 0) {
        const u = mesh.material.uniforms, grey = new THREE.Color('#c9d6e2');
        for (const [k, c] of [['uZenith', T.zenith], ['uMid', T.mid], ['uHorizon', T.horizon], ['uSun', T.sun], ['uTop', T.cTop], ['uLow', T.cLow]]) u[k].value.set(c).lerp(grey, soft);
        u.uSunDir.value.copy(this.sunDir); u.uGlow.value = T.glow;
    }

    initSky() {
        const sky = this.sky = this.makeSky(2200);
        sky.renderOrder = -10;
        sky.frustumCulled = false;
        this.scene.add(sky);
    }

    // Luz de entorno a partir del propio cielo: rellena las sombras de azul, no de gris
    makeEnv(T) {
        const pmrem = new THREE.PMREMGenerator(this.renderer), envScene = new THREE.Scene(), dome = this.makeSky(90, 1.05, 0);
        this.tintSky(dome, T, 0.5);
        // Un suelo verde tenue para que el rebote de luz desde abajo no sea azul
        const ground = new THREE.Mesh(new THREE.SphereGeometry(50, 16, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#4f7038', side: THREE.BackSide }));
        envScene.add(dome, ground);
        const tex = pmrem.fromScene(envScene, 0.02).texture;
        pmrem.dispose();
        for (const m of [dome, ground]) { m.geometry.dispose(); m.material.dispose(); }
        return tex;
    }

    initLights() {
        const sun = this.sun = new THREE.DirectionalLight('#ffffff', 4.4);
        sun.castShadow = true;
        sun.shadow.mapSize.set(512, 512); // 512 por defecto para rendimiento máximo
        sun.shadow.bias = -0.0003;
        sun.shadow.normalBias = 0.4;
        sun.shadow.camera.near = 1;
        sun.shadow.camera.far = 1600;
        this.scene.add(sun, sun.target);
        this.shadowCache = new ShadowCache(this.renderer, this.scene, sun);
        // Relleno del cielo algo azulado: las sombras quedan frescas y con color, no grises
        this.hemi = new THREE.HemisphereLight('#ffffff', '#ffffff', 1);
        this.scene.add(this.hemi);
    }

    // Nubes "de algodón": grupos de esferas fusionadas en una sola geometría por nube
    initClouds() {
        const rand = (() => { let s = 99; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
        // Claras por arriba y por el lado del sol, con color por debajo (setTime pone los colores)
        const mat = this.cloudMat = new THREE.ShaderMaterial({
            uniforms: { uTop: { value: new THREE.Color() }, uLow: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) } }, fog: false,
            vertexShader: `uniform vec3 uSunDir; varying float vLit;
                void main() { vec3 n = normalize(mat3(modelMatrix) * normal); vLit = n.y * 0.62 + dot(n, uSunDir) * 0.42; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `uniform vec3 uTop, uLow; varying float vLit;
                void main() { gl_FragColor = vec4(mix(uLow, uTop, smoothstep(-0.5, 0.5, vLit)), 1.0);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`,
        });
        this.clouds = new THREE.Group();
        for (let k = 0; k < 26; k++) {
            const parts = [];
            const n = 9 + Math.floor(rand() * 7);
            for (let i = 0; i < n; i++) {
                const mid = 1 - Math.abs(i / (n - 1) - 0.5) * 1.5, r = 10 + mid * 26 * (0.6 + rand() * 0.6);   // (gordas en el centro)
                const g = new THREE.IcosahedronGeometry(r, 2);
                g.scale(1, 0.85, 1);
                g.translate((i - n / 2) * 15 + rand() * 12, r * 0.45 + rand() * 6, (rand() - 0.5) * 34);
                parts.push(g);
            }
            const geo = mergeGeometries(parts);
            const mesh = new THREE.Mesh(geo, mat);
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
            uShallow: { value: new THREE.Color('#3fe0d8') },
            uDeep: { value: new THREE.Color('#0b6fc4') },
            uAbsorb: { value: new THREE.Vector3(0.9, 0.3, 0.2) }, // el rojo se absorbe antes (agua turquesa)
            uHorizon: { value: new THREE.Color('#a9dcff') },
            uZenith: { value: new THREE.Color('#3f9cf2') },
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
                    float waves = mix(0.3, 0.08, smoothstep(40.0, 600.0, dist)) * mix(0.35, 1.0, smoothstep(0.0, 2.0, dm));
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
                    vec3 body = mix(uDeep, uShallow, trans.g) * (0.8 + 0.3 * max(uSunDir.y, 0.0));
                    vec3 col = mix(body, sky, F * 0.75) + uSunColor * spec * 0.6;
                    // Vetas claras de dibujo: líneas finas donde se cruzan las dos capas de olas
                    float cell = abs(n1.x - n2.y) + abs(n1.y + n2.x) * 0.5;
                    float lines = (1.0 - smoothstep(0.03, 0.09, cell)) * (1.0 - smoothstep(40.0, 260.0, dist));
                    col = mix(col, vec3(0.75, 0.97, 1.0), lines * 0.28);
                    // Transparencia: se ve el fondo donde hay poca agua; transición suave con la costa
                    float alpha = clamp(1.0 - trans.b * 0.75, 0.0, 1.0) * 0.6 + 0.4 * smoothstep(0.1, 1.2, dm);
                    alpha = max(alpha, F);
                    alpha *= smoothstep(0.0, 0.25, dm);
                    // Espuma: franja que va y viene en la orilla, rota por las propias normales
                    float shore = 1.0 - smoothstep(0.05, 0.75 + 0.3 * sin(t * 1.4 + dm * 5.0), dm);
                    float foam = shore * smoothstep(0.02, 0.2, n1.x * 0.5 + n2.y * 0.5 + 0.2);
                    foam = max(foam, 1.0 - smoothstep(0.1, 0.22, dm));   // (cerco blanco pegado a la orilla)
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
        this.tintWater();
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
        geo.computeVertexNormals();   // (sin normales, el AO de Alta y Ultra salía inválido y el agua se veía negra)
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
        // La sombra tira a azul y no llega a negro (sobre la nieve quedaban manchas grises)
        ao.blendMaterial.fragmentShader = ao.blendMaterial.fragmentShader.replace('mix(vec3(1.), texel.rgb, intensity)', 'mix(vec3(1.), mix(vec3(0.34, 0.40, 0.54), vec3(1.), texel.rgb), intensity)');
        // El AO va a media resolución (¼ de los píxeles): es un sombreado suave, apenas se nota
        const aoSetSize = ao.setSize.bind(ao);
        ao.setSize = (w, h) => aoSetSize(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
        ao.setSize(width, height);
        // Lo recortado por su textura (hojas) y lo transparente no entra con lo demás: contaría como tarjetas enteras y dejaría
        // flecos oscuros alrededor de los árboles. Las hojas se dibujan aparte, recortadas y en negro, y donde hay negro no se
        // oscurece nada (si no, sobre los troncos y las copas se veía la sombra de lo que tienen detrás).
        // Se quitan por su capa y no con visible: InstanceCull puede volver a repartir las piezas a mitad del fotograma y las encendía
        const aoHide = ao.overrideVisibility.bind(ao), aoShow = ao.restoreVisibility.bind(ao), cut = (m) => m && (m.transparent || m.alphaTest > 0), out = [], LEAF = 29, marks = new Map();
        const mark = (m) => {
            if (!marks.has(m)) {
                const k = new THREE.MeshBasicMaterial({ color: 0x000000, map: m.map, alphaTest: m.alphaTest, side: m.side, fog: false, toneMapped: false });
                k.onBeforeCompile = m.onBeforeCompile; k.customProgramCacheKey = () => 'marca' + m.customProgramCacheKey();
                marks.set(m, k);
            }
            return marks.get(m);
        };
        ao.overrideVisibility = () => {
            aoHide();   // (apunta lo que se ve; restoreVisibility lo devuelve)
            this.scene.traverse(o => { if (o.layers.mask && (o.isSprite || o.userData.noAO || o.isMesh && (Array.isArray(o.material) ? o.material.every(cut) : cut(o.material)))) { out.push([o, o.layers.mask, o.material]); o.layers.mask = 0; } });
        };
        ao.restoreVisibility = () => {
            const leaves = out.filter(([o, k, m]) => k & 1 && o.visible && m.alphaTest > 0 && !m.transparent && !o.isSprite && !o.userData.noAO);
            if (leaves.length) {
                const r = this.renderer, auto = r.autoClear, cam = this.camera.layers.mask, bg = this.scene.background;
                for (const [o, , m] of leaves) { o.layers.set(LEAF); o.material = mark(m); }
                r.autoClear = false; this.scene.background = null; this.camera.layers.set(LEAF);
                r.setRenderTarget(ao.normalRenderTarget); r.render(this.scene, this.camera);
                r.autoClear = auto; this.scene.background = bg; this.camera.layers.mask = cam;
            }
            for (const [o, k, m] of out) { o.layers.mask = k; if (o.material !== m) o.material = m; }
            out.length = 0;
            aoShow();
        };
        for (const m of [ao.gtaoMaterial, ao.pdMaterial]) {
            const was = m.fragmentShader;
            m.fragmentShader = was.replace(/vec3 viewNormal = getViewNormal\(vUv\);/, '$& if (dot(viewNormal, viewNormal) > 2.5) { gl_FragColor = vec4(1.0); return; }');
            if (m.fragmentShader === was) console.warn('Sombra ambiental: no se ha podido poner la marca de las hojas');
            m.needsUpdate = true;
        }
        composer.addPass(ao);
        const bloom = this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.2, 0.5, 0.96);
        // Un solo píxel inválido (NaN, de una derivada nula con MSAA) se extendía por todo el desenfoque y dejaba la pantalla en
        // negro: se descarta al entrar en el brillo, mirando los bits (el compilador se salta isnan y las comparaciones)
        const hp = bloom.materialHighPassFilter, read = 'vec4 texel = texture2D( tDiffuse, vUv );', hs = hp.fragmentShader;
        hp.fragmentShader = hs.replace(read, `${read}
            if (any(equal(floatBitsToUint(texel) & uvec4(0x7f800000u), uvec4(0x7f800000u)))) texel = vec4(0.0);`);
        if (hp.fragmentShader === hs) console.warn('Brillo: no se ha podido poner el filtro de píxeles inválidos');
        composer.addPass(bloomOnly(bloom));
        composer.addPass(this.gradePass = new FinalPass(bloom, GRADE_SHADER));   // (suma el brillo, tono y color)
        this.tintGrade();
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
    //  - Ultra: MSAA 4×, AO (a media resolución) + bloom, sombras 4096 de borde ancho y suave
    //  - Alta:  MSAA 4×, AO (a media resolución) + bloom, sombras 3072 de borde ancho y suave
    //  - Media: MSAA 2×, bloom y color, sombras 2048 suavizadas
    //  - Baja:  antialias del canvas, sin posprocesado, sombras 1024 (MÁXIMO RENDIMIENTO)
    applyQuality() {
        if (!this.composer) return;
        this.aoPass.enabled = this.quality === 'ultra' || this.quality === 'high';
        this.bloomPass.enabled = this.quality !== 'low';
        // (Baja se dibuja directa al lienzo; si este se creó sin antialias, por el composer, sin brillo ni color)
        this.direct = this.quality === 'low' && this.renderer.getContextAttributes().antialias;
        this.gradePass.graded = this.quality !== 'low';
        const samples = this.direct ? 0 : this.quality === 'medium' || this.quality === 'low' ? 2 : 4;
        for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) {
            if (t.samples !== Math.max(1, samples)) { t.samples = Math.max(1, samples); t.dispose(); }
        }
        const dpr = this.resScale || 1;   // (menos de 1 solo si la gráfica no llega: setBudget)
        if (this.renderer.getPixelRatio() !== dpr) {
            this.renderer.setPixelRatio(dpr);
            const s = this.renderer.getSize(new THREE.Vector2());
            this.resize(s.x, s.y);
        }
        const mapSize = this.quality === 'ultra' || this.quality === 'high' ? 4096 : this.quality === 'medium' ? 3072 : 1024;
        this.sun.shadow.mapSize.setScalar(Math.round(mapSize * (1 + SHADOW_PAD) / 8) * 8);
        this.box = null;
        // Tipo de sombras: básicas (rápidas) en Baja; suavizadas en las demás, con el borde más ancho en Alta y Ultra
        const newType = this.quality === 'low' ? THREE.BasicShadowMap : THREE.PCFSoftShadowMap;
        this.sun.shadow.radius = this.quality === 'high' || this.quality === 'ultra' ? 2 : 1;
        if (this.renderer.shadowMap.type !== newType) {
            this.renderer.shadowMap.type = newType;
        }
        if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }

    // Lo que manda el regulador (FrameBudget.js): sombras cada n fotogramas y resolución
    setBudget({ shadows, scale }) {
        this.shadowEvery = shadows;
        if (scale === (this.resScale || 1)) return;
        this.resScale = scale;
        this.renderer.setPixelRatio(scale);
        const s = this.renderer.getSize(new THREE.Vector2());
        this.resize(s.x, s.y);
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
        this.sky.material.uniforms.uTime.value = this.time;
        if (this.water) this.water.material.uniforms.uTime.value = this.time;
        this.clouds.children.forEach(c => {
            c.position.x += c.userData.speed * dt;
            if (c.position.x > 1400) c.position.x = -1400;
            // Ocultar las que quedan pegadas a la cámara (atravesarlas tapa toda la vista)
            c.visible = c.position.distanceTo(this.camera.position) > 220;
        });
        const camDist = this.camera.position.distanceTo(focus);
        // Hasta 320 m: de más lejos las sombras apenas se distinguen y la pasada dibujaría casi todo el mapa
        const size = THREE.MathUtils.clamp(camDist * 1.3, 85, 320);
        // El cuadro no se mueve hasta que lo que se mira se sale del margen (o cambia mucho el tamaño, o la hora)
        const b = this.box, dir = this.sunDir;
        _sx.set(0, 1, 0).cross(dir).normalize(); _sy.copy(dir).cross(_sx);
        const near = b && b.dir.equals(dir) && Math.abs(b.size - size) <= b.size * 0.15;
        let ax = 0, ay = 0;
        if (near) {
            _sd.subVectors(focus, b.at);
            const pad = b.size * SHADOW_PAD, dx = _sd.dot(_sx), dy = _sd.dot(_sy);
            if (Math.abs(dx) < pad && Math.abs(dy) < pad && Math.abs(_sd.dot(dir)) < 100) return;
            // Andando, el nuevo cuadro se adelanta un poco hacia donde se va: dura más
            const d = Math.hypot(dx, dy);
            if (d < pad * 3) { ax = dx / d * pad * 0.6; ay = dy / d * pad * 0.6; }
        }
        const keep = near ? b.size : size, half = keep * (1 + SHADOW_PAD), sc = this.sun.shadow.camera;
        if (sc.right !== half) {
            sc.left = sc.bottom = -half; sc.right = sc.top = half;
            sc.updateProjectionMatrix();
        }
        // Encajado en la rejilla de texels, vista desde el sol: la sombra de lo que está quieto sale siempre igual
        const texel = (2 * half) / this.sun.shadow.mapSize.x, snap = (v) => Math.round(v / texel) * texel;
        const at = new THREE.Vector3().addScaledVector(_sx, snap(focus.dot(_sx) + ax)).addScaledVector(_sy, snap(focus.dot(_sy) + ay)).addScaledVector(dir, focus.dot(dir));
        this.box = { size: keep, dir: dir.clone(), at };
        this.sun.target.position.copy(at);
        this.sun.position.copy(at).addScaledVector(dir, 700);
    }

    render() {
        // Las sombras, una vez por fotograma: cada pasada que dibuja la escena (la oclusión ambiental) las repetía. Y si va
        // justo, un fotograma sí y otro no (siguen en su sitio aunque se mueva la cámara)
        const sm = this.renderer.shadowMap;
        this.shadowN = (this.shadowN || 0) + 1;
        sm.autoUpdate = false; sm.needsUpdate = !this.sun.shadow.map || this.shadowN % (this.shadowEvery || 1) === 0;
        if (this.composer && !this.direct) {
            // (la profundidad de la escena no la lee nadie después: sin esto se copiaba entera con el antialias)
            for (const t of [this.composer.renderTarget1, this.composer.renderTarget2]) this.renderer.properties.get(t).__ignoreDepthValues = true;
            this.composer.render();
        }
        else this.renderer.render(this.scene, this.camera);
        sm.autoUpdate = true;
    }
}
