import 'dotenv/config';
import { PrismaClient, RoleName } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as argon2 from 'argon2';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

const PERMISSIONS = [
  // Users
  'read:users', 'create:users', 'update:users', 'delete:users',
  // Students
  'read:students', 'create:students', 'update:students', 'delete:students',
  // Teachers
  'read:teachers', 'create:teachers', 'update:teachers', 'delete:teachers',
  // Parents
  'read:parents', 'create:parents', 'update:parents',
  // Courses
  'read:courses', 'create:courses', 'update:courses', 'delete:courses',
  // Announcements
  'read:announcements', 'create:announcements', 'update:announcements', 'delete:announcements',
  // Reports
  'read:reports',
  // Enrollments
  'read:enrollments', 'create:enrollments', 'update:enrollments',
  // Grades
  'read:grades', 'create:grades', 'update:grades',
  // Attendance
  'read:attendance', 'create:attendance',
  // Messaging
  'read:messages', 'send:messages',
  // Files
  'upload:files', 'download:files',
];

const ROLE_PERMISSIONS: Record<string, string[]> = {
  ADMIN: PERMISSIONS, // admin has all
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

async function main() {
  console.log('🌱 Starting seed...');

  // Create permissions
  console.log('Creating permissions...');
  for (const action of PERMISSIONS) {
    await prisma.permission.upsert({
      where: { action },
      create: { action, description: `Permission to ${action.replace(':', ' ')}` },
      update: {},
    });
  }

  // Create roles
  console.log('Creating roles...');
  const roles: Record<string, any> = {};
  for (const roleName of Object.values(RoleName)) {
    const role = await prisma.role.upsert({
      where: { name: roleName },
      create: { name: roleName, description: `${roleName} role` },
      update: {},
    });
    roles[roleName] = role;
  }

  // Assign permissions to roles
  console.log('Assigning permissions to roles...');
  for (const [roleName, permActions] of Object.entries(ROLE_PERMISSIONS)) {
    const role = roles[roleName];
    const permissions = await prisma.permission.findMany({ where: { action: { in: permActions } } });

    await prisma.rolePermission.deleteMany({ where: { roleId: role.id } });
    await prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: role.id, permissionId: p.id })),
      skipDuplicates: true,
    });
  }

  // Create admin user
  console.log('Creating admin user...');
  const adminPasswordHash = await argon2.hash('Admin123!');
  const adminRole = roles['ADMIN'];

  await prisma.user.upsert({
    where: { username: 'admin' },
    create: {
      username: 'admin',
      email: 'admin@colegio.edu.pe',
      passwordHash: adminPasswordHash,
      firstName: 'Admin',
      lastName: 'SML',
      roleId: adminRole.id,
      status: 'ACTIVE',
    },
    update: {
      passwordHash: adminPasswordHash,
      status: 'ACTIVE',
      roleId: adminRole.id,
    },
  });

  // Create sample academic year
  console.log('Creating academic year...');
  const academicYear = await prisma.academicYear.upsert({
    where: { name: '2026' },
    create: {
      name: '2026',
      startDate: new Date('2026-03-01'),
      endDate: new Date('2026-12-20'),
      status: 'ACTIVE',
    },
    update: {
      startDate: new Date('2026-03-01'),
      endDate: new Date('2026-12-20'),
      status: 'ACTIVE',
    },
  });

  // Create periods
  const periods = [
    { name: 'I Bimestre', startDate: '2026-03-01', endDate: '2026-04-30', order: 1 },
    { name: 'II Bimestre', startDate: '2026-05-01', endDate: '2026-06-30', order: 2 },
    { name: 'III Bimestre', startDate: '2026-07-15', endDate: '2026-09-30', order: 3 },
    { name: 'IV Bimestre', startDate: '2026-10-01', endDate: '2026-12-20', order: 4 },
  ];

  for (const p of periods) {
    await prisma.period.upsert({
      where: { id: `seed-period-${p.order}` },
      create: { id: `seed-period-${p.order}`, academicYearId: academicYear.id, ...p, startDate: new Date(p.startDate), endDate: new Date(p.endDate) },
      update: {},
    });
  }

  // Create sample section
  const section = await prisma.section.upsert({
    where: { id: 'seed-section-1a' },
    create: { id: 'seed-section-1a', name: 'A', grade: '1ro Secundaria', level: 'Secundaria', academicYearId: academicYear.id, capacity: 30 },
    update: {},
  });

  // Create sample teacher user
  const teacherHash = await argon2.hash('Teacher123!');
  const teacherUser = await prisma.user.upsert({
    where: { username: 'profesor' },
    create: {
      username: 'profesor',
      email: 'profesor@colegio.edu.pe',
      passwordHash: teacherHash,
      firstName: 'Carlos',
      lastName: 'Mendoza',
      roleId: roles['TEACHER'].id,
      status: 'ACTIVE',
    },
    update: {
      passwordHash: teacherHash,
      status: 'ACTIVE',
      roleId: roles['TEACHER'].id,
    },
  });

  const teacher = await prisma.teacher.upsert({
    where: { userId: teacherUser.id },
    create: { userId: teacherUser.id, teacherCode: 'TCH-001' },
    update: {},
  });

  // Create sample course
  const course = await prisma.course.upsert({
    where: { code: 'MAT-001' },
    create: { name: 'Matemáticas', code: 'MAT-001', grade: '1ro Secundaria', level: 'Secundaria', hours: 5, status: 'ACTIVE' },
    update: {},
  });

  // Create teacher assignment
  await prisma.teacherAssignment.upsert({
    where: { teacherId_courseId_sectionId: { teacherId: teacher.id, courseId: course.id, sectionId: section.id } },
    create: { teacherId: teacher.id, courseId: course.id, sectionId: section.id, academicYearId: academicYear.id, isActive: true },
    update: {},
  });

  // Create sample student user
  const studentHash = await argon2.hash('Student123!');
  const studentUser = await prisma.user.upsert({
    where: { username: 'estudiante' },
    create: {
      username: 'estudiante',
      email: 'estudiante@colegio.edu.pe',
      passwordHash: studentHash,
      firstName: 'Ana',
      lastName: 'García',
      roleId: roles['STUDENT'].id,
      status: 'ACTIVE',
    },
    update: {
      passwordHash: studentHash,
      status: 'ACTIVE',
      roleId: roles['STUDENT'].id,
    },
  });

  const student = await prisma.student.upsert({
    where: { userId: studentUser.id },
    create: { userId: studentUser.id, studentCode: 'STU-001', status: 'ACTIVE' },
    update: {},
  });

  // Create enrollment
  await prisma.enrollment.upsert({
    where: { studentId_academicYearId: { studentId: student.id, academicYearId: academicYear.id } },
    create: { studentId: student.id, sectionId: section.id, academicYearId: academicYear.id, status: 'ACTIVE' },
    update: {},
  });

  // Create sample parent user
  const parentHash = await argon2.hash('Parent123!');
  const parentUser = await prisma.user.upsert({
    where: { username: 'padre' },
    create: {
      username: 'padre',
      email: 'padre@colegio.edu.pe',
      passwordHash: parentHash,
      firstName: 'Luis',
      lastName: 'García',
      roleId: roles['PARENT'].id,
      status: 'ACTIVE',
    },
    update: {
      passwordHash: parentHash,
      status: 'ACTIVE',
      roleId: roles['PARENT'].id,
    },
  });

  const parent = await prisma.parent.upsert({
    where: { userId: parentUser.id },
    create: { userId: parentUser.id, relationship: 'Padre', occupation: 'Ingeniero' },
    update: {},
  });

  // Link parent to student
  await prisma.studentParent.upsert({
    where: { studentId_parentId: { studentId: student.id, parentId: parent.id } },
    create: { studentId: student.id, parentId: parent.id, isPrimary: true },
    update: {},
  });

  console.log('✅ Seed completed!');
  console.log('\n📋 Test credentials:');
  console.log('  ADMIN:   admin       / Admin123!');
  console.log('  TEACHER: profesor    / Teacher123!');
  console.log('  STUDENT: estudiante  / Student123!');
  console.log('  PARENT:  padre       / Parent123!');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
