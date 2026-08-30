import { RoleName } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

const PERMISSIONS = [
  'read:users', 'create:users', 'update:users', 'delete:users',
  'read:students', 'create:students', 'update:students', 'delete:students',
  'read:teachers', 'create:teachers', 'update:teachers', 'delete:teachers',
  'read:parents', 'create:parents', 'update:parents',
  'read:courses', 'create:courses', 'update:courses', 'delete:courses',
  'read:announcements', 'create:announcements', 'update:announcements', 'delete:announcements',
  'read:reports',
  'read:enrollments', 'create:enrollments', 'update:enrollments',
  'read:grades', 'create:grades', 'update:grades',
  'read:attendance', 'create:attendance',
  'read:messages', 'send:messages',
  'upload:files', 'download:files',
];

const ROLE_PERMISSIONS: Record<string, string[]> = {
  ADMIN: PERMISSIONS,
  TEACHER: [
    'read:students', 'read:teachers',
    'read:courses', 'read:announcements',
    'read:grades', 'create:grades', 'update:grades',
    'read:attendance', 'create:attendance',
    'read:messages', 'send:messages',
    'upload:files', 'download:files',
  ],
  STUDENT: [
    'read:courses', 'read:announcements',
    'read:grades', 'read:attendance',
    'read:messages', 'send:messages',
    'upload:files', 'download:files',
  ],
  PARENT: [
    'read:students', 'read:courses', 'read:announcements',
    'read:grades', 'read:attendance',
    'read:messages', 'send:messages',
    'upload:files', 'download:files',
  ],
};

/** Crea roles y permisos si faltan. Seguro de llamar varias veces. */
export async function ensureRolesAndPermissions(prisma: PrismaService): Promise<void> {
  for (const action of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { action },
      create: { action, description: `Permission to ${action.replace(':', ' ')}` },
      update: {},
    });
  }

  const roles: Record<string, { id: string }> = {};
  for (const roleName of Object.values(RoleName)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      create: { name: roleName, description: `${roleName} role` },
      update: {},
    });
    roles[roleName] = role;
  }

  for (const [roleName, permActions] of Object.entries(ROLE_PERMISSIONS)) {
    const role = roles[roleName];
    const permissions = await prisma.permission.findMany({
      where: { action: { in: permActions } },
    });
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
      skipDuplicates: true,
    });
  }
}
