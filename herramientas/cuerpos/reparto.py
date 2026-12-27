# Los 7 cuerpos base y cómo se viste cada personaje del reparto.
import math
import numpy as np
from formas import *

# Medidas respecto a la constitución media (1). Cara: mandíbula, nariz, labios, ojos… de cada cuerpo.
CUERPOS = {
    'forjada':  dict(sexo='f', pecho=1.10, cintura=1.08, cadera=1.04, brazo=1.16, muslo=1.10, gemelo=1.06, busto=1.0, cuello=1.08, mandibula=1.06, menton=1.1, nariz=1.0, narizl=.9, labios=1.0, ojos=.98, ceja=1.1, arco=.002, rasgado=.08),
    'brisa':    dict(sexo='f', pecho=.96, cintura=.95, cadera=.99, brazo=.93, muslo=.98, gemelo=.95, busto=1.0, cuello=.94, mandibula=.90, menton=.85, cara=.97, nariz=.85, narizl=.8, labios=1.1, ojos=1.08, moflete=1.05, ceja=.85, arco=.005, rasgado=.12),
    'agil':     dict(sexo='f', pecho=1.02, cintura=.98, cadera=.97, brazo=1.04, muslo=1.03, gemelo=1.0, busto=.92, cuello=1.0, mandibula=.97, menton=.95, nariz=.92, narizl=1.0, labios=1.18, ojos=1.02, ceja=1.0, arco=.004, rasgado=.20, moflete=1.1),
    'atleta':   dict(sexo='m', pecho=1.0, cintura=.98, cadera=.97, brazo=1.02, muslo=1.02, gemelo=1.0, mandibula=1.08, menton=1.2, barbilla=.003, nariz=1.08, narizl=1.1, labios=.9, ojos=.92, ceja=1.25, arco=.001, frente=1.1, rasgado=.06),
    'coloso':   dict(sexo='m', pecho=1.09, cintura=1.12, cadera=1.05, fondo=1.10, brazo=1.18, muslo=1.13, gemelo=1.12, cuello=1.15, mandibula=1.2, menton=1.4, barbilla=.004, cara=1.05, nariz=1.25, narizl=1.1, labios=.85, ojos=.86, ceja=1.5, arco=0, frente=1.25),
    'espigado': dict(sexo='m', pecho=.93, cintura=.88, cadera=.92, fondo=.92, brazo=.88, muslo=.90, gemelo=.90, cuello=.92, mandibula=.95, menton=.95, barbilla=.007, cara=.95, nariz=1.0, narizl=1.5, labios=.85, ojos=.94, ceja=1.1, arco=.005, moflete=.9),
    'bonachon': dict(sexo='m', pecho=1.03, cintura=1.16, cadera=1.06, fondo=1.12, barriga=1.0, brazo=1.08, muslo=1.08, gemelo=1.06, cuello=1.05, mandibula=1.10, menton=1.1, cara=1.06, moflete=1.35, nariz=1.3, narizl=.9, labios=1.0, ojos=.98, ceja=1.3, arco=.003),
}
# manga / guante / bota: hasta dónde llega la manga y dónde empieza el guante (en el brazo del maniquí m) y alto de la bota.
# patron: el dibujo de la prenda (Outfit3D.js): 0 lisa, 1 rayas, 2 cremallera, 3 peto, 4 bandolera
REPARTO = {
    'brasa':    dict(cuerpo='forjada', tirantes=1,  manga=.45, guante=.60, bota=.32, patron=3, cargo=0, rodillera=.008),
    'marejada': dict(cuerpo='coloso',   manga=.70, guante=.71, bota=.24, patron=2, holgura=2.2, pantalon=1.8, cargo=1, arrugas=1.15),
    'farolero': dict(cuerpo='espigado', tirantes=1, manga=.66, guante=.66, bota=.36, patron=2, cargo=0, pantalon=.6, cuello_alto=.05),
    'zumbia':   dict(cuerpo='brisa', tirantes=1,    manga=.45, guante=.62, bota=.36, patron=1, cargo=0, pantalon=1.1),
    'estafeta': dict(cuerpo='atleta', bufanda='bufanda',   manga=.62, guante=.62, bota=.40, patron=4, cargo=1, bolsillos=0, holgura=1.6),
    'maceta':   dict(cuerpo='bonachon', tirantes=1, manga=.42, guante=.62, bota=.34, patron=3, cargo=1, pantalon=1.6),
    'nimbo':    dict(cuerpo='brisa',    manga=.62, guante=.62, bota=.38, patron=0, cargo=0, pantalon=.3, holgura=1.5),
    'tictac':   dict(cuerpo='espigado', manga=.68, guante=.68, bota=.22, patron=2, cargo=0, pantalon=.5, bolsillos=1, cuello_alto=.045),
    'voltio':   dict(cuerpo='atleta', bufanda='acolchado', acolchado=1,   manga=.60, guante=.60, bota=.20, patron=2, cargo=1, holgura=2.2, pantalon=1.8),
    'musgo':    dict(cuerpo='bonachon', tirantes=1, bufanda='pelo', manga=.45, guante=.60, bota=.40, patron=4, cargo=1, bolsillos=0),
    'cornisa':  dict(cuerpo='agil', bufanda='capucha',     manga=.235, guante=.70, bota=.20, patron=2, cargo=1, pantalon=1.3),
}
TOP, CUERO, PELO, PELO2 = 5, 12, 13, 14


# Casco de pelo pegado al cráneo, con el nacimiento más alto por delante. e: grosor
def casquete(G, e=.012, frente=1.745, nuca=1.60, sien=1.70):
    d = ell(G, (0, 1.738, -.016), (.083 + e, .091 + e, .100 + e))
    ax = np.abs(G.x); fr = ss(-.02, .06, G.z)
    corte = nuca + (sien - nuca) * ss(-.07, .0, G.z) + (frente - sien) * fr - .012 * ss(.03, .08, ax) * fr
    return smax(d, corte - G.y, .010)
# Surcos de los mechones: rayas a lo largo de una dirección (ang: ángulo alrededor de la cabeza)
def mechones(G, n=26, a=.0035, s=0, cz=-.02, giro=8):
    an = np.arctan2(G.x, G.z - cz); w = ruido(G.x * 22, G.y * 16, G.z * 22, s) * 2.2
    u = np.abs(np.sin(an * n * .5 + G.y * giro + w)); v = np.abs(np.sin(an * n * 1.27 + G.y * giro * 1.7 + w * 1.5))
    return (u ** .7 - .6) * a + (v - .6) * a * .4
def mechon(G, pts, r0, r1, plano=1.0):   # un mechón que sigue unos puntos y acaba en punta
    d = None; n = len(pts) - 1
    for i in range(n):
        a, b = r0 + (r1 - r0) * (i / n) ** 1.4, r0 + (r1 - r0) * ((i + 1) / n) ** 1.4; c = rcone(G, pts[i], pts[i + 1], a, b)
        d = c if d is None else smin(d, c, .008)
    return d
def une(l, k):
    d = l[0]
    for q in l[1:]: d = smin(d, q, k)
    return d


def pelo(n, G):   # [(volumen, zona, triángulos)]
    if n == 'brasa':       # recogido tirante con moño y mechones sueltos en las sienes
        h = casquete(G, .010, 1.752, 1.612, 1.712) - mechones(G, 34, .0036, 1, -.02, 3)
        bun = ell(G, (0, 1.835, -.078), (.050, .046, .050)); an = np.arctan2(G.x, G.z + .078); bun = bun - (np.abs(np.sin(an * 3 + (G.y - 1.83) * 60)) - .5) * .008
        h = smin(h, bun, .012)
        for q in (1, -1): h = smin(h, mechon(G, [(q * .070, 1.755, .062), (q * .086, 1.715, .052), (q * .083, 1.665, .050), (q * .074, 1.622, .058)], .012, .002), .010)
        return [(h, PELO, 4200)]
    if n == 'zumbia':      # raya al medio y dos trenzas
        h = casquete(G, .011, 1.738, 1.605, 1.70) - mechones(G, 30, .0036, 2, -.02, 6)
        h = h + np.exp(-(G.x / .004) ** 2) * ss(1.76, 1.80, G.y) * .006
        for q in (1, -1):
            for i in range(9):
                y = 1.672 - i * .0245; r = .0215 * (1 - i * .045); x = q * (.088 + .012 * math.sin(min(1, i / 4) * 1.5)); z = .008 + i * .004
                for k in (1, -1): h = smin(h, ell(G, (x + k * .0085, y + (.006 if k > 0 else -.006), z), (r * .82, r * .92, r * .86), (0, 0, k * .7)), .0035)
            h = smin(h, mechon(G, [(x, y - .02, z), (x + q * .002, y - .045, z + .002)], .013, .004), .005)
        return [(h, PELO, 5200)]
    if n == 'estafeta':    # gorro de aviador de cuero con orejeras y flequillo que asoma
        ax = np.abs(G.x)
        g = ell(G, (0, 1.740, -.014), (.099, .108, .117)); low = 1.752 - ss(.055, .0, G.z) * .155 + ss(-.02, -.08, G.z) * .02
        g = smax(g, low - G.y, .008); g = smin(g, smax(ell(G, (0, 1.740, -.014), (.104, .113, .122)), np.abs(G.y - low - .006) - .006, .006), .004)   # (ribete)
        g = g - .0026 * np.exp(-((ax - .040) / .0035) ** 2) * ss(1.76, 1.78, G.y) - .0010 * ruido(G.x * 60, G.y * 60, G.z * 60, 2)
        f = une([mechon(G, [(x, 1.768, .085), (x * 1.2 + .006, 1.748, .108), (x * 1.4 + .018, 1.722 + abs(x) * .1, .104 - abs(x) * .5)], .015, .003) for x in (-.048, -.030, -.012, .006, .024)], .005)
        return [(g, CUERO, 3400), (f - mechones(G, 40, .0020, 3), PELO, 1300)]
    if n == 'nimbo':       # pelo de nube
        c = [(0, 1.868, -.015, .078), (.066, 1.846, .020, .058), (-.066, 1.850, .016, .060), (.105, 1.775, -.022, .052), (-.105, 1.772, -.02, .054), (0, 1.815, -.095, .080), (.078, 1.745, -.088, .060), (-.078, 1.745, -.09, .060), (.026, 1.800, .078, .043), (-.036, 1.796, .076, .047),
             (.076, 1.790, .056, .038), (-.082, 1.780, .050, .036), (.03, 1.91, .02, .045), (-.035, 1.905, -.03, .05), (.09, 1.685, -.07, .046), (-.09, 1.685, -.07, .046), (.0, 1.67, -.115, .062), (.05, 1.632, -.10, .042), (-.05, 1.63, -.10, .042)]
        h = une([sph(G, q[:3], q[3]) for q in c], .012); r = ruido(G.x * 42, G.y * 42, G.z * 42, 4)
        return [(h - np.abs(r - .5) * .016 + .004, PELO, 5200)]
    if n == 'tictac':      # raya al lado, patillas y bigote retorcido
        h = casquete(G, .009, 1.752, 1.622, 1.70) - mechones(G, 32, .0030, 5, -.02, 5)
        for q in (1, -1):
            h = smin(h, ell(G, (q * .079, 1.662, .022), (.006, .034, .013)), .008)
        b = None
        for q in (1, -1):
            m = mechon(G, [(q * .003, 1.6185, .1045), (q * .020, 1.6130, .1010), (q * .038, 1.6100, .0880), (q * .053, 1.6170, .0760), (q * .058, 1.6290, .0720), (q * .052, 1.6350, .0740)], .0078, .0022)
            b = m if b is None else np.minimum(b, m)
        b = b - (np.abs(np.sin(np.abs(G.x) * 150 + G.y * 420)) - .5) * .0011
        return [(h, PELO, 2600), (b, PELO, 1100)]
    if n == 'voltio':      # cresta de rayos, con los lados rapados
        h = casquete(G, .005, 1.756, 1.625, 1.712) - mechones(G, 60, .0010, 6)
        l = []
        for i, (z, L, t) in enumerate([(.066, .070, .75), (.040, .105, .42), (.006, .125, .10), (-.032, .115, -.25), (-.066, .095, -.65), (-.092, .070, -1.05)]):
            y0 = 1.812 - z * z * 3.4; c, s = math.cos(t), math.sin(t); k = 1 if i % 2 else -1
            l.append(mechon(G, [(0, y0 - .015, z), (k * .010, y0 + L * .42 * c, z + L * .45 * s), (-k * .004, y0 + L * .60 * c, z + L * .62 * s), (k * .012, y0 + L * 1.12 * c, z + L * 1.15 * s)], .031, .0015))
            for q in (1, -1): l.append(mechon(G, [(q * .020, y0 - .022, z - .012), (q * .034, y0 + L * .30 * c, z - .012 + L * .35 * s), (q * .030, y0 + L * .45 * c, z - .012 + L * .5 * s), (q * .050, y0 + L * .80 * c, z - .012 + L * .85 * s)], .024, .0015))
        m = une(l, .005) - (np.abs(np.sin(G.x * 150 + G.z * 40)) - .5) * .0014
        return [(h, PELO2, 1300), (m, PELO, 4200)]
    if n == 'musgo':       # flequillo revuelto y barba corta, bajo la capucha
        l = [mechon(G, [(x, 1.785, .062), (x * 1.2 + d * .3, 1.758, .100), (x * 1.35 + d, 1.722, .103)], .018, .002) for x, d in ((-.052, -.012), (-.032, .010), (-.012, -.010), (.010, .012), (.032, -.008), (.052, .012))]
        h = une(l, .005) - mechones(G, 30, .0024, 7)
        # barba: sigue la mandíbula y deja libre la boca
        ax = np.abs(G.x)
        b = ell(G, (0, 1.612, .012), (.079, .062, .092)); b = smin(b, ell(G, (0, 1.572, .062), (.036, .030, .030)), .03)
        b = smax(b, G.y - (1.628 + ss(.035, .075, ax) * .04), .008); b = smax(b, -ell(G, (0, 1.608, .100), (.032, .013, .035)), .006); b = smax(b, -G.z - .012, .01)
        bg = une([mechon(G, [(q * .003, 1.6195, .1030), (q * .022, 1.6150, .0980), (q * .036, 1.6000, .0840)], .0068, .0030) for q in (1, -1)], .004)
        b = smin(b, bg, .006) - (np.abs(np.sin(G.x * 210 + ruido(G.x * 40, G.y * 40, G.z * 40, 8) * 3)) - .5) * .0030
        # capucha: por delante deja ver la cara, por detrás cae en punta
        k = smin(ell(G, (0, 1.728, -.020), (.112, .122, .128)), rcone(G, (0, 1.79, -.10), (0, 1.735, -.175), .055, .018), .06); k = smin(k, ell(G, (0, 1.61, -.055), (.105, .075, .085)), .05)
        hu = np.sqrt((G.x / .083) ** 2 + ((G.y - 1.690) / .108) ** 2) - 1; k = smax(k, -np.maximum(hu * .085, .0 - G.z - .0 + .01), .012)
        k = smin(k, np.sqrt((hu * .088) ** 2 + (G.z - .062 + ((G.y - 1.69) * 2.2) ** 2 * .9 + ax * .25) ** 2) - .0115, .010)
        k = k - pliegue(G, (12, 12, 12), 31, .4) * .0045
        return [(h, PELO, 1700), (b, PELO, 2300), (k, TOP, 3600)]
    if n == 'cornisa':     # melena corta con las puntas hacia dentro y flequillo de otro color
        h = casquete(G, .013, 1.752, 1.60, 1.71)
        l = []
        for i in range(17):
            a = 1.25 + i * (2 * math.pi - 2.5) / 16; s, c = math.sin(a), math.cos(a); R = .096; ln = .0 if i % 2 else .010
            l.append(mechon(G, [(s * .078, 1.768, c * .088 - .016), (s * R, 1.712, c * R * 1.08 - .014), (s * (R + .008), 1.655, c * R * 1.10 - .012), (s * (R - .004), 1.606 - ln, c * R * 1.02 - .008), (s * (R - .022), 1.588 - ln, c * R * .86 - .006)], .023, .007))
        h = smin(h, une(l, .006), .010) - mechones(G, 40, .0026, 9, -.014, 2)
        fl = une([mechon(G, [(-.040 + i * .010, 1.800 - i * .003, .060), (-.010 + i * .017, 1.778 - i * .004, .098 - i * .006), (.022 + i * .017, 1.738 - i * .006, .097 - i * .010), (.044 + i * .012, 1.708 - i * .012, .080 - i * .010)], .0155, .003) for i in range(4)], .004)
        fl = fl - (np.abs(np.sin((G.y + G.x * .8) * 200)) - .5) * .0020
        return [(h, PELO, 4600), (fl, PELO2, 1700)]
    return []
