// Datos ficticios para la prueba: 10 iglesias PRO + 1 GRATUITO, con historial.
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';

const prisma = new PrismaClient();
const dias = (n) => new Date(Date.now() + n * 86_400_000);
const num = (i) => String(i).padStart(2, '0');
const password = await bcrypt.hash('ClaveK6-2026', 10);

const usuario = (id, email, rol, iglesiaId) => ({
  id, email, rol, iglesiaId, password,
  username: id, nombre: 'Prueba', apellido: id,
  mustChangePassword: false, onboardingCompletado: true, activo: true,
});

for (let i = 1; i <= 10; i++) {
  const ig = `igl_k6_${num(i)}`;
  const pastor = `pastor_${num(i)}`;
  await prisma.iglesia.create({
    data: { id: ig, nombre: `Iglesia K6 ${num(i)}`, comuna: 'Ñuñoa', region: 'Metropolitana', plan: 'PRO', proximaFacturacion: dias(20) },
  });
  await prisma.usuario.create({ data: usuario(pastor, `pastor${num(i)}@k6.local`, 'MANAGER', ig) });
  await prisma.categoriaFinanciera.createMany({
    data: [
      { id: `${ig}_diezmo`, nombre: 'Diezmos', tipo: 'INGRESO', iglesiaId: ig },
      { id: `${ig}_luz`, nombre: 'Servicios básicos', tipo: 'EGRESO', iglesiaId: ig },
    ],
  });
  await prisma.movimientoFinanciero.createMany({
    data: Array.from({ length: 300 }, (_, n) => ({
      iglesiaId: ig, creadoPorId: pastor, descripcion: `Movimiento ${n}`, fecha: dias(-n),
      monto: 1000 + n * 10, tipo: n % 3 ? 'INGRESO' : 'EGRESO', categoriaId: n % 3 ? `${ig}_diezmo` : `${ig}_luz`,
    })),
  });
  await prisma.evento.createMany({
    data: Array.from({ length: 100 }, (_, n) => ({
      id: `${ig}_evento_${n}`, iglesiaId: ig, creadoPorId: pastor, titulo: `Culto ${n}`, tipo: 'CULTO',
      fechaInicio: dias(n - 50), fechaFin: new Date(dias(n - 50).getTime() + 7_200_000),
    })),
  });
  await prisma.integrante.createMany({
    data: Array.from({ length: 150 }, (_, n) => ({
      iglesiaId: ig, nombreCompleto: `Integrante ${n}`, email: `i${n}@k6.local`, telefono: '+56900000000',
    })),
  });
  await prisma.nota.createMany({
    data: Array.from({ length: 30 }, (_, n) => ({
      id: `${ig}_nota_${n}`, iglesiaId: ig, creadoPorId: pastor, titulo: `Nota ${n}`, fechaLimite: dias(n),
    })),
  });
}

await prisma.iglesia.create({
  data: { id: 'igl_k6_gratis', nombre: 'Iglesia K6 Gratis', comuna: 'Ñuñoa', region: 'Metropolitana', plan: 'GRATUITO', origen: 'AUTOSERVICIO' },
});
await prisma.usuario.createMany({
  data: [
    usuario('superadmin', 'superadmin@k6.local', 'SUPER_ADMIN', null),
    usuario('gratis', 'gratis@k6.local', 'MANAGER', 'igl_k6_gratis'),
    usuario('secretaria', 'secretaria@k6.local', 'USUARIO', 'igl_k6_01'), // solo módulo AGENDA
    usuario('bloqueo', 'bloqueo@k6.local', 'USUARIO', 'igl_k6_01'), // se bloquea a propósito
  ],
});
await prisma.accesoModulo.create({ data: { usuarioId: 'secretaria', iglesiaId: 'igl_k6_01', modulo: 'AGENDA' } });
await prisma.$disconnect();
