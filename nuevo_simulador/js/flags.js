// Banderas de país de los jugadores (campo `pais` del roster, código ISO de 2 letras en minúscula).
// El jugador humano guarda el suyo en stf_play_country. Las imágenes vienen de flagcdn.com (solo se
// pide el código del país); sin conexión no se ve la bandera y no pasa nada.

export const COUNTRIES = {
    es: 'España', pt: 'Portugal', fr: 'Francia', de: 'Alemania', it: 'Italia', gb: 'Reino Unido', ie: 'Irlanda',
    nl: 'Países Bajos', be: 'Bélgica', ch: 'Suiza', at: 'Austria', dk: 'Dinamarca', no: 'Noruega', se: 'Suecia',
    fi: 'Finlandia', pl: 'Polonia', cz: 'Chequia', sk: 'Eslovaquia', hu: 'Hungría', ro: 'Rumanía', bg: 'Bulgaria',
    gr: 'Grecia', rs: 'Serbia', hr: 'Croacia', si: 'Eslovenia', ba: 'Bosnia y Herzegovina', mk: 'Macedonia del Norte',
    al: 'Albania', me: 'Montenegro', xk: 'Kosovo', ua: 'Ucrania', by: 'Bielorrusia', ru: 'Rusia', lt: 'Lituania',
    lv: 'Letonia', ee: 'Estonia', md: 'Moldavia', tr: 'Turquía', il: 'Israel', is: 'Islandia', lu: 'Luxemburgo',
    us: 'Estados Unidos', ca: 'Canadá', mx: 'México', cu: 'Cuba', do: 'República Dominicana', pr: 'Puerto Rico',
    gt: 'Guatemala', cr: 'Costa Rica', pa: 'Panamá', sv: 'El Salvador', hn: 'Honduras', ni: 'Nicaragua',
    br: 'Brasil', ar: 'Argentina', cl: 'Chile', uy: 'Uruguay', py: 'Paraguay', pe: 'Perú', co: 'Colombia',
    ve: 'Venezuela', ec: 'Ecuador', bo: 'Bolivia',
    au: 'Australia', nz: 'Nueva Zelanda', jp: 'Japón', kr: 'Corea del Sur', cn: 'China', hk: 'Hong Kong', tw: 'Taiwán',
    th: 'Tailandia', vn: 'Vietnam', ph: 'Filipinas', id: 'Indonesia', my: 'Malasia', sg: 'Singapur', in: 'India',
    pk: 'Pakistán', sa: 'Arabia Saudí', ae: 'Emiratos Árabes', qa: 'Catar', kw: 'Kuwait', bh: 'Baréin', om: 'Omán',
    jo: 'Jordania', lb: 'Líbano', eg: 'Egipto', ma: 'Marruecos', dz: 'Argelia', tn: 'Túnez', iq: 'Irak', ir: 'Irán',
    za: 'Sudáfrica', ng: 'Nigeria', kz: 'Kazajistán', ge: 'Georgia', am: 'Armenia', az: 'Azerbaiyán',
};

const KEY = 'stf_play_country';
export function myCountry() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
export function setMyCountry(c) { try { localStorage.setItem(KEY, c || ''); } catch (e) { /* sin almacenamiento */ } _t = 0; }

let _map = null, _t = 0;
function countryMap() {
    if (_map && Date.now() - _t < 1500) return _map;
    _map = new Map();
    try {
        for (const j of JSON.parse(localStorage.getItem('stf_jugadores') || '[]')) if (j && j.pais) _map.set(String(j.nombre).toLowerCase(), j.pais);
        const me = localStorage.getItem('stf_play_name'), c = myCountry();
        if (me && c) _map.set(me.trim().toLowerCase(), c);
    } catch (e) { /* nada */ }
    _t = Date.now();
    return _map;
}

export function countryOf(name) { return countryMap().get(String(name ?? '').trim().toLowerCase()) || ''; }
const url = (c) => `https://flagcdn.com/w40/${c}.png`;

export function flagImg(code) {
    if (!code || !/^[a-z]{2}$/.test(code)) return '';
    return `<img class="stf-flag" src="${url(code)}" alt="${code.toUpperCase()}" title="${COUNTRIES[code] || code.toUpperCase()}" loading="lazy" onerror="this.remove()">`;
}
export function flag(name) { return flagImg(countryOf(name)); }
export function withFlag(name) { return flag(name) + (name ?? ''); }
// Etiquetas de dúo ("A x B" / "A / B"): una bandera por jugador
export function flagged(label) {
    return String(label ?? '').split(/( x | \/ )/).map(s => / x | \/ /.test(s) && s.length <= 3 ? s : withFlag(s)).join('');
}
// Bandera de fondo de una tarjeta del roster
export function flagBg(name) {
    const c = countryOf(name);
    return c ? `<div class="stf-flag-bg" style="background-image:url('${url(c)}')"></div>` : '';
}
// <select> de países (para preguntar el del jugador)
export function countryOptions(selected = '') {
    const list = Object.entries(COUNTRIES).sort((a, b) => a[1].localeCompare(b[1], 'es'));
    return `<option value="">País…</option>` + list.map(([c, n]) => `<option value="${c}"${c === selected ? ' selected' : ''}>${n}</option>`).join('');
}
