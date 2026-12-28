// Pasada final del posprocesado (Atmosphere3D): brillo + tono + color en un solo dibujo a pantalla completa.
// Antes eran tres (sumar el brillo a la escena, OutputPass y el ajuste de color), cada uno sobre un destino con MSAA que
// había que volver a resolver. Las cuentas son las mismas y en el mismo orden.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { OutputShader } from 'three/addons/shaders/OutputShader.js';

// grade: { uniforms, glsl } con una función vec4 stfGrade(vec4 color, vec2 uv)
export class FinalPass extends Pass {
    constructor(bloom, grade) {
        super();
        this.bloom = bloom; this.graded = true; this.sig = '';
        this.uniforms = { tDiffuse: { value: null }, tBloom: { value: null }, toneMappingExposure: { value: 1 }, ...THREE.UniformsUtils.clone(grade.uniforms) };
        const put = (s, a, b) => { if (!s.includes(a)) console.warn('Pasada final: ha cambiado el shader de salida de Three'); return s.replace(a, b); };
        let f = put(OutputShader.fragmentShader, 'uniform sampler2D tDiffuse;', 'uniform sampler2D tDiffuse;\n#ifdef STF_BLOOM\nuniform sampler2D tBloom;\n#endif');
        f = put(f, 'void main() {', grade.glsl + '\nvoid main() {');
        f = put(f, 'gl_FragColor = texture2D( tDiffuse, vUv );', `gl_FragColor = texture2D( tDiffuse, vUv );
            #ifdef STF_BLOOM
            vec4 stfB = texture2D( tBloom, vUv );
            gl_FragColor += stfB * stfB.a;   // (mezcla aditiva: SRC_ALPHA, ONE)
            #endif`);
        const end = f.lastIndexOf('}');
        f = f.slice(0, end) + '#ifdef STF_GRADE\ngl_FragColor = stfGrade( gl_FragColor, vUv );\n#endif\n}';
        this.material = new THREE.RawShaderMaterial({ name: 'StfFinal', uniforms: this.uniforms, vertexShader: OutputShader.vertexShader, fragmentShader: f, depthTest: false, depthWrite: false });
        this.fsQuad = new FullScreenQuad(this.material);
    }
    render(renderer, writeBuffer, readBuffer) {
        const u = this.uniforms, on = this.bloom.enabled, sig = [renderer.outputColorSpace, renderer.toneMapping, on, this.graded].join();
        u.tDiffuse.value = readBuffer.texture; u.toneMappingExposure.value = renderer.toneMappingExposure;
        u.tBloom.value = on ? this.bloom.renderTargetsHorizontal[0].texture : null;
        if (sig !== this.sig) {
            this.sig = sig;
            const d = this.material.defines = {};
            if (THREE.ColorManagement.getTransfer(renderer.outputColorSpace) === THREE.SRGBTransfer) d.SRGB_TRANSFER = '';
            if (renderer.toneMapping === THREE.ACESFilmicToneMapping) d.ACES_FILMIC_TONE_MAPPING = '';
            if (on) d.STF_BLOOM = '';
            if (this.graded) d.STF_GRADE = '';
            this.material.needsUpdate = true;
        }
        renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
        this.fsQuad.render(renderer);
    }
    dispose() { this.material.dispose(); this.fsQuad.dispose(); }
}

// UnrealBloomPass sin su último paso (sumar el brillo a la escena): lo deja en renderTargetsHorizontal[0]
export function bloomOnly(bloom) {
    const X = new THREE.Vector2(1, 0), Y = new THREE.Vector2(0, 1);
    bloom.render = function (renderer, writeBuffer, readBuffer) {
        const q = this.fsQuad, auto = renderer.autoClear;
        const draw = (mat, to) => { q.material = mat; renderer.setRenderTarget(to); q.render(renderer); };
        renderer.autoClear = false;   // (cada dibujo tapa su destino entero)
        this.highPassUniforms.tDiffuse.value = readBuffer.texture;
        this.highPassUniforms.luminosityThreshold.value = this.threshold;
        draw(this.materialHighPassFilter, this.renderTargetBright);
        let from = this.renderTargetBright;
        for (let i = 0; i < this.nMips; i++) {
            const m = this.separableBlurMaterials[i], u = m.uniforms, h = this.renderTargetsHorizontal[i], v = this.renderTargetsVertical[i];
            u.colorTexture.value = from.texture; u.direction.value = X; draw(m, h);
            u.colorTexture.value = h.texture; u.direction.value = Y; draw(m, v);
            from = v;
        }
        const c = this.compositeMaterial.uniforms;
        c.bloomStrength.value = this.strength; c.bloomRadius.value = this.radius; c.bloomTintColors.value = this.bloomTintColors;
        draw(this.compositeMaterial, this.renderTargetsHorizontal[0]);
        renderer.autoClear = auto;
    };
    return bloom;
}
