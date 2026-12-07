# Evidencias de sistema

## Aplicación

El código fuente está en la raíz de este repositorio:

| Parte | Carpeta | Tecnología | En línea |
|---|---|---|---|
| Backend (API) | [`/backend`](../../../backend) | NestJS 10, Prisma 5, PostgreSQL (Supabase) | https://api.evangelicapp.cl |
| Frontend | [`/frontend`](../../../frontend) | Next.js 15, React 18, TailwindCSS | https://app.evangelicapp.cl |

Versión entregada: **v2.0.0** (cierre del Sprint 5, 13-11-2026). Las instrucciones para levantar el proyecto están en
el [`README.md`](../../../README.md) de la raíz y en el de cada carpeta.

## Base de datos

- `Base de datos/Diagrama base de datos.png`: modelo entidad-relación.
- `Base de datos/schema.prisma`: esquema de la base de datos (copia de `/backend/prisma/schema.prisma`).
- Migraciones: [`/backend/prisma/migrations`](../../../backend/prisma/migrations).

El aislamiento entre iglesias se aplica en la base de datos con Row Level Security (RLS): el backend se conecta con un
rol sin `BYPASSRLS` y cada consulta lleva el contexto de la iglesia.
