// Prueba de EvangelicApp con Grafana k6.   Uso: npm run k6   (ver k6/README.md)
import http from 'k6/http';
import { check, group, sleep } from 'k6';
import { Counter } from 'k6/metrics';

const URL = __ENV.BASE_URL || 'http://127.0.0.1:3900';
const PERFIL = __ENV.PERFIL || 'express';
const CLAVE = 'ClaveK6-2026';

// Freno de seguridad: esta prueba nunca debe apuntar a producción por accidente.
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(URL)) {
  throw new Error(`Solo se permite probar en local, no en ${URL}`);
}

// Métricas propias: lo más grave que le puede pasar a este sistema.
const fugas = new Counter('fugas_entre_iglesias');
const errores5xx = new Counter('errores_5xx');

// ---------------------------------------------------------------- 1. ESCENARIOS
const unaVez = (exec) => ({ executor: 'shared-iterations', vus: 1, iterations: 1, exec });
const SIN_CARGA = { funcional: unaVez('funcional'), seguridad: unaVez('seguridad'), limite: unaVez('limite') };

const PERFILES = {
  // ~10 s: ¿funciona y es seguro? Sin carga. Ideal para mostrar en vivo.
  humo: SIN_CARGA,
  // ~2 min: todo.
  express: {
    ...SIN_CARGA,
    carga: { // uso normal: 30 usuarios a la vez
      executor: 'ramping-vus', exec: 'pastor', startTime: '10s', startVUs: 0,
      stages: [{ duration: '15s', target: 30 }, { duration: '40s', target: 30 }, { duration: '5s', target: 0 }],
    },
    ingresos: { // 2 logins por segundo mientras hay carga
      executor: 'constant-arrival-rate', exec: 'ingreso', startTime: '10s',
      rate: 2, timeUnit: '1s', duration: '60s', preAllocatedVUs: 10,
    },
    pico: { // salto brusco a 100 usuarios (domingo después del culto)
      executor: 'ramping-vus', exec: 'pastor', startTime: '75s', startVUs: 0,
      stages: [{ duration: '5s', target: 100 }, { duration: '25s', target: 100 }, { duration: '5s', target: 0 }],
    },
  },
  // ~2 min: sube hasta 400 usuarios para encontrar dónde empieza a degradarse.
  quiebre: Object.fromEntries([50, 100, 200, 300, 400].map((vus, i) => [
    `vus_${vus}`, { executor: 'constant-vus', exec: 'pastor', vus, duration: '20s', startTime: `${i * 25}s`, gracefulStop: '5s' },
  ])),
};

// ------------------------------------------------ 2. CRITERIOS DE ACEPTACIÓN
// Si alguno no se cumple, k6 termina con error (sirve para CI).
const CRITERIOS = {
  humo: {},
  express: {
    'http_req_duration{scenario:carga}': ['p(95)<500'],
    'http_req_duration{scenario:ingresos}': ['p(95)<1500'],
    'http_req_duration{scenario:pico}': ['p(95)<1500'],
    'http_req_failed{scenario:carga}': ['rate<0.01'],
    'http_req_failed{scenario:pico}': ['rate<0.01'],
  },
  // Sin metas de latencia: solo separa los resultados por escalón.
  quiebre: Object.fromEntries([50, 100, 200, 300, 400].flatMap((v) => [
    [`http_req_duration{scenario:vus_${v}}`, ['p(95)>=0']],
    [`http_reqs{scenario:vus_${v}}`, ['count>=0']],
    [`http_req_failed{scenario:vus_${v}}`, ['rate>=0']],
  ])),
};

export const options = {
  scenarios: PERFILES[PERFIL],
  thresholds: {
    checks: [PERFIL === 'quiebre' ? 'rate>=0' : 'rate==1'], // en quiebre se espera que falle
    fugas_entre_iglesias: ['count==0'],
    errores_5xx: ['count==0'],
    ...CRITERIOS[PERFIL],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

// --------------------------------------------------------------- 3. UTILIDADES
// La API limita por IP. Cada iteración simula a una persona distinta con su IP.
const ipNueva = () => `10.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;

function pedir(metodo, ruta, { sesion, ip, body, espera = [200, 201, 204], csrf = true, nombre } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Forwarded-For': ip || ipNueva() };
  if (sesion) {
    headers.Cookie = `access_token=${sesion.token}; csrf_token=${sesion.csrf}`;
    if (csrf) headers['X-CSRF-Token'] = sesion.csrf;
  }
  const res = http.request(metodo, URL + ruta, body ? JSON.stringify(body) : null, {
    headers,
    jar: null,
    tags: { name: nombre || `${metodo} ${ruta.split('?')[0]}` },
    responseCallback: http.expectedStatuses(...espera), // un 403 esperado no es un fallo
  });
  errores5xx.add(res.status >= 500 ? 1 : 0);
  return res;
}

function login(email, password = CLAVE, espera = [200]) {
  const res = pedir('POST', '/auth/login', { body: { email, password }, espera });
  const sesion = res.status === 200
    ? { token: res.cookies.access_token[0].value, csrf: res.json('csrfToken'), iglesiaId: res.json('usuario.iglesiaId') }
    : null;
  http.cookieJar().clear(URL); // las cookies se mandan a mano, por usuario
  return { res, sesion };
}

const fecha = (dias) => new Date(Date.now() + dias * 86400000).toISOString();
const codigo = (res, esperado, nombre) => check(res, { [`${nombre} → ${esperado}`]: (r) => r.status === esperado });

/** Toda fila de la respuesta debe ser de la iglesia que preguntó. */
function soloMiIglesia(res, sesion) {
  if (res.status !== 200) return;
  const ajenas = res.json().filter((fila) => fila.iglesiaId !== sesion.iglesiaId).length;
  fugas.add(ajenas);
  check(res, { 'solo devuelve datos de mi iglesia': () => ajenas === 0 });
}

// ------------------------------- 4. PREPARACIÓN (una vez, antes de los escenarios)
export function setup() {
  const entrar = (email) => {
    const { sesion, res } = login(email);
    if (!sesion) throw new Error(`No se pudo iniciar sesión con ${email}: ${res.status} ${res.body}. ¿Está corriendo "npm run k6:entorno"?`);
    return sesion;
  };
  return {
    pastores: Array.from({ length: 10 }, (_, i) => entrar(`pastor${String(i + 1).padStart(2, '0')}@k6.local`)),
    superadmin: entrar('superadmin@k6.local'),
    secretaria: entrar('secretaria@k6.local'),
    gratis: entrar('gratis@k6.local'),
  };
}

// ---------------------------------------------------------------- 5. PRUEBAS
/** Recorrido de un pastor. Lo usan los escenarios de carga, pico y quiebre. */
export function pastor({ pastores }) {
  const sesion = pastores[(__VU + __ITER) % pastores.length];
  const ip = ipNueva();
  const ver = (ruta) => {
    const res = pedir('GET', ruta, { sesion, ip });
    check(res, { 'lectura responde 200': (r) => r.status === 200 });
    return res;
  };

  // Mismos rangos de fecha que pide el frontend: agenda a 30 días y finanzas del mes.
  const agenda = `from=${fecha(0)}&to=${fecha(30)}`;
  const mes = `from=${fecha(-30)}&to=${fecha(0)}`;

  ver('/dashboard');
  sleep(0.3);
  soloMiIglesia(ver(`/agenda/eventos?${agenda}`), sesion);
  sleep(0.3);
  soloMiIglesia(ver(`/finanzas/movimientos?${mes}`), sesion);
  ver(`/finanzas/movimientos/dashboard?${mes}`);
  sleep(0.3);
  soloMiIglesia(ver('/integrantes'), sesion);
  ver('/red/feed');

  if (Math.random() < 0.3) { // 3 de cada 10 además escriben
    const nota = pedir('POST', '/notas', { sesion, ip, body: { titulo: 'Nota de carga' } });
    if (check(nota, { 'escritura responde 201': (r) => r.status === 201 })) {
      pedir('DELETE', `/notas/${nota.json('id')}`, { sesion, ip, nombre: 'DELETE /notas/:id' });
    }
  }
  sleep(0.5);
}

export function ingreso() {
  const n = String(1 + Math.floor(Math.random() * 10)).padStart(2, '0');
  codigo(login(`pastor${n}@k6.local`).res, 200, 'login bajo carga');
}

export function funcional({ pastores, superadmin }) {
  const sesion = pastores[0];
  group('Funcional', () => {
    for (const ruta of ['/auth/me', '/dashboard', '/agenda/eventos', '/finanzas/movimientos', '/finanzas/categorias',
      '/finanzas/departamentos', '/integrantes', '/notas', '/ceremonias/bautizos', '/ceremonias/matrimonios',
      '/usuarios/equipo', '/mi-iglesia', '/red/iglesias', '/red/feed', '/notificaciones']) {
      codigo(pedir('GET', ruta, { sesion }), 200, `GET ${ruta}`);
    }
    codigo(pedir('GET', '/superadmin/dashboard', { sesion: superadmin }), 200, 'GET /superadmin/dashboard');

    const enUnDia = (h) => new Date(Date.now() + 86400000 + h * 3600000).toISOString();
    const evento = pedir('POST', '/agenda/eventos', {
      sesion, body: { titulo: 'Reunión k6', tipo: 'REUNION', fechaInicio: enUnDia(0), fechaFin: enUnDia(1) },
    });
    codigo(evento, 201, 'crear evento');
    codigo(pedir('GET', `/agenda/eventos/${evento.json('id')}`, { sesion, nombre: 'GET /agenda/eventos/:id' }), 200, 'leer evento creado');

    const mov = (monto) => ({ monto, categoriaId: `${sesion.iglesiaId}_diezmo`, fecha: enUnDia(-24), descripcion: 'Diezmo k6', medioPago: 'EFECTIVO' });
    codigo(pedir('POST', '/finanzas/movimientos', { sesion, body: mov(15000) }), 201, 'crear movimiento financiero');
    codigo(pedir('POST', '/finanzas/movimientos', { sesion, body: mov(-5), espera: [400] }), 400, 'rechaza monto negativo');
  });
}

export function seguridad({ pastores, superadmin, secretaria, gratis }) {
  const [a, b] = pastores; // pastores de dos iglesias distintas
  group('Seguridad', () => {
    codigo(pedir('GET', '/finanzas/movimientos', { espera: [401] }), 401, 'sin sesión');
    codigo(pedir('GET', '/finanzas/movimientos', { sesion: { token: `${a.token}x`, csrf: a.csrf }, espera: [401] }), 401, 'token adulterado');
    codigo(pedir('POST', '/notas', { sesion: a, csrf: false, body: { titulo: 'x' }, espera: [403] }), 403, 'escritura sin token CSRF');

    // Aislamiento entre iglesias
    const ajeno = (metodo, ruta, body) => pedir(metodo, ruta, { sesion: a, body, espera: [404], nombre: `${metodo} (recurso ajeno)` });
    codigo(ajeno('GET', `/agenda/eventos/${b.iglesiaId}_evento_1`), 404, 'leer evento de otra iglesia');
    codigo(ajeno('PATCH', `/notas/${b.iglesiaId}_nota_1`, { titulo: 'hackeada' }), 404, 'editar nota de otra iglesia');
    codigo(ajeno('DELETE', `/notas/${b.iglesiaId}_nota_1`), 404, 'borrar nota de otra iglesia');
    soloMiIglesia(pedir('GET', `/finanzas/movimientos?iglesiaId=${b.iglesiaId}`, { sesion: a }), a);

    // Roles, módulos y plan
    codigo(pedir('GET', '/superadmin/dashboard', { sesion: a, espera: [403] }), 403, 'pastor en panel de SuperAdmin');
    codigo(pedir('GET', '/agenda/eventos', { sesion: secretaria }), 200, 'secretaria con módulo Agenda');
    codigo(pedir('GET', '/finanzas/movimientos', { sesion: secretaria, espera: [403] }), 403, 'secretaria sin módulo Finanzas');
    codigo(pedir('GET', '/red/feed', { sesion: gratis }), 200, 'plan gratuito en la Red');
    codigo(pedir('GET', '/finanzas/movimientos', { sesion: gratis, espera: [403] }), 403, 'plan gratuito en Finanzas');

    // Entradas maliciosas
    const busqueda = pedir('GET', '/iglesias?search=Iglesia%20K6', { sesion: superadmin });
    check(busqueda, { 'búsqueda normal sí encuentra iglesias': (r) => r.status === 200 && r.body.includes('igl_k6_') });
    const sqli = pedir('GET', `/iglesias?search=${encodeURIComponent("' OR '1'='1")}`, { sesion: superadmin });
    check(sqli, { 'inyección SQL no devuelve filas': (r) => r.status === 200 && !r.body.includes('igl_k6_') });
    codigo(pedir('POST', '/notas', { sesion: a, body: { titulo: 'x', iglesiaId: b.iglesiaId }, espera: [400] }), 400, 'campo iglesiaId inyectado');

    // Fuerza bruta: tras 3 fallos, ni la clave correcta entra
    for (let i = 0; i < 3; i++) login('bloqueo@k6.local', 'clave-mala', [401, 403, 423, 429]);
    const bloqueada = login('bloqueo@k6.local', CLAVE, [401, 403, 423, 429]).res;
    check(bloqueada, { 'cuenta bloqueada tras 3 claves malas': (r) => r.status >= 400 && r.status < 500 });
  });
}

/** 130 peticiones desde una sola IP: las primeras 120 pasan, el resto recibe 429. */
export function limite({ pastores }) {
  const ip = ipNueva();
  const estados = http.batch(Array.from({ length: 130 }, () => ['GET', `${URL}/auth/me`, null, {
    headers: { Cookie: `access_token=${pastores[1].token}`, 'X-Forwarded-For': ip },
    tags: { name: 'GET /auth/me (límite)' },
    responseCallback: http.expectedStatuses(200, 429),
  }])).map((r) => r.status);
  check(estados, {
    'límite: pasan 120 por minuto': (e) => e.filter((s) => s === 200).length === 120,
    'límite: las 10 restantes reciben 429': (e) => e.filter((s) => s === 429).length === 10,
  });
}
