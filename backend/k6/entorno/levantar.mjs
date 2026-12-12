// npm run k6:entorno → base limpia + GoTrue + backend real en http://127.0.0.1:3900
// Todo queda en este equipo. Ctrl+C apaga el backend y borra los contenedores.
import { execSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';

const aqui = dirname(fileURLToPath(import.meta.url));
const backend = resolve(aqui, '../..');
const compose = `docker compose -f "${resolve(aqui, 'docker-compose.yml')}"`;
const AUTH = 'http://127.0.0.1:3999';
const DB = '127.0.0.1:55432/evangelicapp_k6';

// Llaves nuevas en cada arranque: no hay ningún secreto guardado en el repo.
const { privateKey } = await generateKeyPair('ES256', { extractable: true });
const jwk = { ...(await exportJWK(privateKey)), kid: 'k6', alg: 'ES256', use: 'sig', key_ops: ['sign', 'verify'] };
const firmar = (role) =>
  new SignJWT({ role }).setProtectedHeader({ alg: 'ES256', kid: 'k6' }).setIssuer(`${AUTH}/auth/v1`)
    .setAudience('authenticated').setIssuedAt().setExpirationTime('1d').sign(privateKey);
const serviceRole = await firmar('service_role');
const secreto = () => randomBytes(32).toString('hex');

const env = {
  ...process.env,
  K6_JWT_SECRET: secreto(),
  K6_JWT_KEYS: JSON.stringify([jwk]),
  // Estas variables le ganan al .env: nada apunta a Supabase ni a servicios reales.
  DATABASE_URL: `postgresql://app_runtime:k6local@${DB}`,
  PORT: '3900',
  NODE_ENV: 'development',
  CORS_ORIGIN: 'http://localhost:3000',
  FRONTEND_URL: 'http://localhost:3000',
  BACKEND_URL: 'http://127.0.0.1:3900',
  JWT_ACCESS_SECRET: secreto(),
  JWT_REFRESH_SECRET: secreto(),
  SUPABASE_JWT_ACCESS_SECRET: secreto(),
  SUPABASE_URL: AUTH,
  SUPABASE_SERVICE_ROLE_KEY: serviceRole,
  SUPABASE_AUTH_TEST_URL: AUTH,
  SUPABASE_AUTH_TEST_SERVICE_ROLE_KEY: serviceRole,
  SUPABASE_AUTH_TEST_ANON_KEY: await firmar('anon'),
  MAIL_PROVIDER: 'smtp',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: '1', // puerto cerrado: no puede salir ningún correo
  RESEND_API_KEY: '',
  WHATSAPP_ACCESS_TOKEN: '',
  WHATSAPP_PHONE_NUMBER_ID: '',
};
const admin = { ...env, DATABASE_URL: `postgresql://postgres:k6local@${DB}` };
const correr = (titulo, cmd, entorno = env) => {
  console.log(`\n▶ ${titulo}`);
  execSync(cmd, { cwd: backend, env: entorno, stdio: 'inherit' });
};

correr('Limpiando entorno anterior', `${compose} down -v --remove-orphans`);
correr('Postgres + GoTrue', `${compose} up -d --wait`);
correr('Migraciones', 'npx prisma migrate deploy', admin);
correr('Datos de prueba', 'node k6/entorno/datos.mjs', admin);
correr('Compilando backend', 'npm run build');

// En Supabase, GoTrue vive bajo /auth/v1. El resto (Realtime) se responde con 202.
const proxy = http.createServer((req, res) => {
  if (!req.url.startsWith('/auth/v1')) {
    req.resume();
    res.writeHead(202).end();
    return;
  }
  const destino = http.request(
    { host: '127.0.0.1', port: 55999, method: req.method, path: req.url.slice(8), headers: req.headers },
    (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); },
  );
  destino.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  req.pipe(destino);
});
proxy.listen(3999, '127.0.0.1');

const api = spawn(process.execPath, ['dist/main'], { cwd: backend, env, stdio: ['ignore', 'ignore', 'inherit'] });
let cerrando = false;
const cerrar = (codigo) => {
  if (cerrando) return;
  cerrando = true;
  api.kill();
  try { execSync(`${compose} down -v`, { env, stdio: 'ignore' }); } catch { /* Docker ya estaba apagado */ }
  process.exit(codigo);
};
process.on('SIGINT', () => cerrar(0));
process.on('SIGTERM', () => cerrar(0));
api.on('exit', (c) => { if (!cerrando) { console.error(`El backend se cerró (código ${c})`); cerrar(1); } });

for (let i = 0; ; i++) {
  try { await fetch('http://127.0.0.1:3900/auth/me'); break; } catch {
    if (i > 60) { console.error('El backend no respondió en 60 s'); cerrar(1); }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
console.log('\n✅ Listo en http://127.0.0.1:3900 — deja esta terminal abierta y corre "npm run k6" en otra. Ctrl+C para apagar.');
