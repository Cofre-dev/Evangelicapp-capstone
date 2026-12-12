// npm run k6 [-- humo|express|quiebre]  → ejecuta k6 y guarda el informe HTML.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = dirname(fileURLToPath(import.meta.url));
const perfil = process.argv[2] ?? 'express';
if (!['humo', 'express', 'quiebre'].includes(perfil)) throw new Error(`Perfil desconocido: ${perfil}`);
const salida = join(aqui, 'resultados');
mkdirSync(salida, { recursive: true });

const instalado = 'C:\\Program Files\\k6\\k6.exe';
const k6 = existsSync(instalado) ? instalado : 'k6';
const informe = join(salida, `${perfil}.html`);
const { status, error } = spawnSync(
  k6,
  ['run', '-e', `PERFIL=${perfil}`, '--summary-export', join(salida, `${perfil}.json`), join(aqui, 'prueba.js')],
  { stdio: 'inherit', env: { ...process.env, K6_WEB_DASHBOARD: 'true', K6_WEB_DASHBOARD_PERIOD: '2s', K6_WEB_DASHBOARD_EXPORT: informe } },
);
if (error) throw error;
console.log(`\nInforme: ${informe}`);
process.exit(status ?? 1);
