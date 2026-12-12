# Pruebas con Grafana k6

k6 simula usuarios (VU, *virtual users*) que usan la API al mismo tiempo, mide tiempos y errores, y los compara con metas.

> **Versión del código:** las pruebas se ejecutaron contra la versión de desarrollo del backend, que incluye la Red de
> iglesias y el plan gratuito. La copia de `backend/` de este repositorio es anterior y no trae esos módulos, por lo que
> `npm run k6:entorno` no funciona aquí sin actualizarla. Los informes están en `Fase 3/Informes k6/`.

## Cómo se corre (desde `backend/`, con Docker Desktop abierto)

```powershell
winget install GrafanaLabs.k6     # una sola vez
npm run k6:entorno                # terminal 1: esperar "✅ Listo" y dejarla abierta
npm run k6 -- humo                # terminal 2: ~20 s, funcional + seguridad. El mejor para mostrar en vivo
npm run k6                        # ~2 min, prueba completa (perfil "express")
npm run k6 -- quiebre             # ~2 min, sube de 50 a 400 usuarios hasta que falla
```

Mientras corre, el panel en vivo está en http://127.0.0.1:5665. Al terminar queda el informe en `k6/resultados/<perfil>.html`.
`npm run k6` solo envuelve este comando: `k6 run -e PERFIL=express k6/prueba.js`.

## Qué se prueba

| Escenario | Carga | Qué valida |
|---|---|---|
| `funcional` | 1 usuario | Los módulos responden; crear evento y movimiento; rechaza monto negativo |
| `seguridad` | 1 usuario | Sesión, CSRF, aislamiento entre iglesias, roles, plan gratuito, inyección SQL, bloqueo por fuerza bruta |
| `limite` | 130 peticiones, 1 IP | Pasan 120 por minuto y 10 reciben 429 |
| `carga` | 30 usuarios, 1 min | Uso normal: dashboard, agenda, finanzas, integrantes, red y notas |
| `ingresos` | 2 logins por segundo | Login con carga de fondo |
| `pico` | 100 usuarios de golpe | Salto brusco de tráfico |

Durante la carga se revisa cada fila de agenda, finanzas e integrantes: si una es de otra iglesia, suma a `fugas_entre_iglesias` y la prueba falla.

## Cómo leer el resultado

- **checks**: verificaciones correctas. **http_req_failed**: peticiones fallidas. **http_reqs**: peticiones por segundo.
- **p(95)**: el 95 % de las peticiones tardó eso o menos. Es mejor que el promedio, que esconde a los usuarios lentos.
- **thresholds**: las metas. Si una no se cumple (✗), k6 termina con error, lo que permite usarlo en integración continua.

## Resultados del 12-12-2026

Express, 3 corridas en el notebook de desarrollo (con 48 % y 91 % de CPU ya en uso antes de la 2.ª y la 3.ª):

| Medida | Meta | Corrida 1 | Corrida 2 | Corrida 3 |
|---|---|---|---|---|
| Checks correctos | 100 % | 100 % (8813) | 100 % (8877) | 100 % (7130) |
| Errores 5xx / fugas entre iglesias | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| p95 carga (30 usuarios) | < 500 ms | 408 ms ✓ | 602 ms ✗ | 839 ms ✗ |
| p95 login | < 1,5 s | 2,46 s ✗ | 2,05 s ✗ | 2,25 s ✗ |
| p95 pico (100 usuarios) | < 1,5 s | 3,53 s ✗ | 2,41 s ✗ | 7,25 s ✗ |

Quiebre (1 corrida con el recorrido definitivo):

| Usuarios | p95 | Fallos |
|---|---|---|
| 50 | 1,0 s | 0 % |
| 100 | 2,0 s | 0 % |
| 200 | 4,1 s | 0 % |
| 300 | 8,0 s | 6,8 % |
| 400 | 24,0 s | 1,1 %, con 4 errores 5xx; casi no atendió (371 peticiones) |

**Conclusión:** la API es correcta y segura bajo carga, sin fallos hasta 200 usuarios simultáneos, pero la latencia no cumple las metas en login ni en pico.

**Hallazgo:** `GET /finanzas/movimientos` sin fechas devuelve todo el historial, sin paginar: 176 KB y 20 peticiones/s, contra 19 KB y 100 peticiones/s filtrando 30 días. El frontend sí manda fechas, pero la API debería obligar un rango o paginar. Además, el patrón RLS duplica el tiempo por consulta (6 → 12 ms en este equipo): es el costo de aislar en la base.

## Alcance

- Es local: backend compilado, PostgreSQL 16 con RLS y el rol `app_runtime`, y GoTrue (el servidor de Supabase Auth). **No mide Render ni Supabase**, así que los tiempos no son los de producción.
- API, base, Auth y k6 comparten un solo equipo; parte de la latencia viene de ahí.
- Realtime se responde simulado, y correo, WhatsApp y Storage no se prueban.
- Cada iteración usa una IP simulada distinta (`X-Forwarded-For`) para no chocar con el límite por IP.
- El script se niega a correr contra una dirección que no sea local.
