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

  // ── Grados (algunos de primaria y secundaria) ────────────────────────────
  console.log('Creating sections, teachers, courses and families...');

  type GradeKey = '3P' | '5P' | '1S' | '3S';
  const grades: Record<GradeKey, { grade: string; level: string; sectionId: string }> = {
    '3P': { grade: '3ro Primaria', level: 'Primaria', sectionId: 'seed-sec-3p-a' },
    '5P': { grade: '5to Primaria', level: 'Primaria', sectionId: 'seed-sec-5p-a' },
    '1S': { grade: '1ro Secundaria', level: 'Secundaria', sectionId: 'seed-section-1a' },
    '3S': { grade: '3ro Secundaria', level: 'Secundaria', sectionId: 'seed-sec-3s-a' },
  };

  const sections: Record<GradeKey, { id: string }> = {} as Record<GradeKey, { id: string }>;
  for (const [key, g] of Object.entries(grades) as [GradeKey, (typeof grades)[GradeKey]][]) {
    sections[key] = await prisma.section.upsert({
      where: { id: g.sectionId },
      create: {
        id: g.sectionId,
        name: 'A',
        grade: g.grade,
        level: g.level,
        academicYearId: academicYear.id,
        capacity: 30,
      },
      update: { grade: g.grade, level: g.level, academicYearId: academicYear.id },
    });
  }

  const hashByPlain = new Map<string, string>();
  async function hashOf(plain: string): Promise<string> {
    const cached = hashByPlain.get(plain);
    if (cached) return cached;
    const h = await argon2.hash(plain);
    hashByPlain.set(plain, h);
    return h;
  }

  async function upsertTeacher(opts: {
    username: string;
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    code: string;
    phone?: string;
    bio?: string;
  }) {
    const user = await prisma.user.upsert({
      where: { username: opts.username },
      create: {
        username: opts.username,
        email: opts.email,
        passwordHash: await hashOf(opts.password),
        firstName: opts.firstName,
        lastName: opts.lastName,
        phone: opts.phone,
        roleId: roles['TEACHER'].id,
        status: 'ACTIVE',
      },
      update: {
        email: opts.email,
        passwordHash: await hashOf(opts.password),
        firstName: opts.firstName,
        lastName: opts.lastName,
        phone: opts.phone,
        status: 'ACTIVE',
        roleId: roles['TEACHER'].id,
      },
    });
    const teacher = await prisma.teacher.upsert({
      where: { userId: user.id },
      create: { userId: user.id, teacherCode: opts.code, bio: opts.bio, status: 'ACTIVE' },
      update: { teacherCode: opts.code, bio: opts.bio, status: 'ACTIVE' },
    });
    return teacher;
  }

  const carlos = await upsertTeacher({
    username: 'profesor',
    email: 'profesor@colegio.edu.pe',
    password: 'Teacher123!',
    firstName: 'Carlos',
    lastName: 'Mendoza',
    code: 'TCH-001',
    phone: '987654321',
    bio: 'Matemática · secundaria',
  });
  const rosa = await upsertTeacher({
    username: 'rosa.quispe',
    email: 'rosa.quispe@colegio.edu.pe',
    password: '41222333',
    firstName: 'Rosa',
    lastName: 'Quispe',
    code: 'TCH-002',
    phone: '987111222',
    bio: 'Comunicación',
  });
  const javier = await upsertTeacher({
    username: 'javier.torres',
    email: 'javier.torres@colegio.edu.pe',
    password: '41333444',
    firstName: 'Javier',
    lastName: 'Torres',
    code: 'TCH-003',
    phone: '987222333',
    bio: 'Ciencia y Tecnología',
  });
  const elena = await upsertTeacher({
    username: 'elena.vargas',
    email: 'elena.vargas@colegio.edu.pe',
    password: '41444555',
    firstName: 'Elena',
    lastName: 'Vargas',
    code: 'TCH-004',
    phone: '987333444',
    bio: 'Personal Social e Historia',
  });
  const diego = await upsertTeacher({
    username: 'diego.rojas',
    email: 'diego.rojas@colegio.edu.pe',
    password: '41555666',
    firstName: 'Diego',
    lastName: 'Rojas',
    code: 'TCH-005',
    phone: '987444555',
    bio: 'Inglés',
  });

  const sched = (
    blocks: { day: string; start: string; end: string }[],
  ) => blocks.map((b) => ({ day: b.day, startTime: b.start, endTime: b.end }));

  type CourseDef = {
    code: string;
    name: string;
    gradeKey: GradeKey;
    hours: number;
    teacherId: string;
    schedule: { day: string; start: string; end: string }[];
  };

  const courseDefs: CourseDef[] = [
    { code: 'MAT-3P', name: 'Matemática', gradeKey: '3P', hours: 6, teacherId: carlos.id, schedule: [{ day: 'Lunes', start: '08:00', end: '09:30' }, { day: 'Jueves', start: '08:00', end: '09:30' }] },
    { code: 'COM-3P', name: 'Comunicación', gradeKey: '3P', hours: 6, teacherId: rosa.id, schedule: [{ day: 'Martes', start: '08:00', end: '09:30' }, { day: 'Viernes', start: '08:00', end: '09:30' }] },
    { code: 'PSO-3P', name: 'Personal Social', gradeKey: '3P', hours: 4, teacherId: elena.id, schedule: [{ day: 'Miércoles', start: '08:00', end: '09:30' }] },
    { code: 'CYT-3P', name: 'Ciencia y Tecnología', gradeKey: '3P', hours: 4, teacherId: javier.id, schedule: [{ day: 'Lunes', start: '10:00', end: '11:30' }] },

    { code: 'MAT-5P', name: 'Matemática', gradeKey: '5P', hours: 6, teacherId: carlos.id, schedule: [{ day: 'Martes', start: '10:00', end: '11:30' }, { day: 'Viernes', start: '10:00', end: '11:30' }] },
    { code: 'COM-5P', name: 'Comunicación', gradeKey: '5P', hours: 6, teacherId: rosa.id, schedule: [{ day: 'Lunes', start: '10:00', end: '11:30' }, { day: 'Jueves', start: '10:00', end: '11:30' }] },
    { code: 'PSO-5P', name: 'Personal Social', gradeKey: '5P', hours: 4, teacherId: elena.id, schedule: [{ day: 'Miércoles', start: '10:00', end: '11:30' }] },
    { code: 'CYT-5P', name: 'Ciencia y Tecnología', gradeKey: '5P', hours: 4, teacherId: javier.id, schedule: [{ day: 'Jueves', start: '08:00', end: '09:30' }] },

    { code: 'MAT-001', name: 'Matemáticas', gradeKey: '1S', hours: 5, teacherId: carlos.id, schedule: [{ day: 'Lunes', start: '08:00', end: '09:30' }, { day: 'Miércoles', start: '08:00', end: '09:30' }] },
    { code: 'COM-1S', name: 'Comunicación', gradeKey: '1S', hours: 5, teacherId: rosa.id, schedule: [{ day: 'Martes', start: '08:00', end: '09:30' }, { day: 'Jueves', start: '08:00', end: '09:30' }] },
    { code: 'CYT-1S', name: 'Ciencia y Tecnología', gradeKey: '1S', hours: 4, teacherId: javier.id, schedule: [{ day: 'Viernes', start: '08:00', end: '09:30' }] },
    { code: 'HIS-1S', name: 'Historia', gradeKey: '1S', hours: 3, teacherId: elena.id, schedule: [{ day: 'Miércoles', start: '10:00', end: '11:30' }] },
    { code: 'ING-1S', name: 'Inglés', gradeKey: '1S', hours: 3, teacherId: diego.id, schedule: [{ day: 'Viernes', start: '10:00', end: '11:30' }] },

    { code: 'MAT-3S', name: 'Matemática', gradeKey: '3S', hours: 5, teacherId: carlos.id, schedule: [{ day: 'Martes', start: '08:00', end: '09:30' }, { day: 'Jueves', start: '10:00', end: '11:30' }] },
    { code: 'COM-3S', name: 'Comunicación', gradeKey: '3S', hours: 5, teacherId: rosa.id, schedule: [{ day: 'Lunes', start: '08:00', end: '09:30' }, { day: 'Miércoles', start: '10:00', end: '11:30' }] },
    { code: 'CYT-3S', name: 'Ciencia y Tecnología', gradeKey: '3S', hours: 4, teacherId: javier.id, schedule: [{ day: 'Viernes', start: '10:00', end: '11:30' }] },
    { code: 'HIS-3S', name: 'Historia', gradeKey: '3S', hours: 3, teacherId: elena.id, schedule: [{ day: 'Jueves', start: '08:00', end: '09:30' }] },
    { code: 'ING-3S', name: 'Inglés', gradeKey: '3S', hours: 3, teacherId: diego.id, schedule: [{ day: 'Martes', start: '10:00', end: '11:30' }] },
  ];

  for (const def of courseDefs) {
    const g = grades[def.gradeKey];
    const course = await prisma.course.upsert({
      where: { code: def.code },
      create: {
        name: def.name,
        code: def.code,
        grade: g.grade,
        level: g.level,
        hours: def.hours,
        status: 'ACTIVE',
        schedule: sched(def.schedule),
      },
      update: {
        name: def.name,
        grade: g.grade,
        level: g.level,
        hours: def.hours,
        status: 'ACTIVE',
        schedule: sched(def.schedule),
      },
    });
    await prisma.teacherAssignment.upsert({
      where: {
        teacherId_courseId_sectionId: {
          teacherId: def.teacherId,
          courseId: course.id,
          sectionId: sections[def.gradeKey].id,
        },
      },
      create: {
        teacherId: def.teacherId,
        courseId: course.id,
        sectionId: sections[def.gradeKey].id,
        academicYearId: academicYear.id,
        isActive: true,
      },
      update: { academicYearId: academicYear.id, isActive: true },
    });
  }

  async function upsertParent(opts: {
    username: string;
    email: string;
    dni: string;
    password?: string;
    firstName: string;
    lastName: string;
    relationship: string;
    occupation?: string;
    phone?: string;
  }) {
    const user = await prisma.user.upsert({
      where: { username: opts.username },
      create: {
        username: opts.username,
        email: opts.email,
        passwordHash: await hashOf(opts.password ?? opts.dni),
        firstName: opts.firstName,
        lastName: opts.lastName,
        phone: opts.phone,
        roleId: roles['PARENT'].id,
        status: 'ACTIVE',
      },
      update: {
        email: opts.email,
        passwordHash: await hashOf(opts.password ?? opts.dni),
        firstName: opts.firstName,
        lastName: opts.lastName,
        phone: opts.phone,
        status: 'ACTIVE',
        roleId: roles['PARENT'].id,
      },
    });
    return prisma.parent.upsert({
      where: { userId: user.id },
      create: { userId: user.id, relationship: opts.relationship, occupation: opts.occupation },
      update: { relationship: opts.relationship, occupation: opts.occupation },
    });
  }

  async function upsertStudent(opts: {
    username: string;
    email: string;
    dni: string;
    password?: string;
    code: string;
    firstName: string;
    lastName: string;
    gradeKey: GradeKey;
    gender?: string;
    birthDate?: string;
  }) {
    const g = grades[opts.gradeKey];
    const user = await prisma.user.upsert({
      where: { username: opts.username },
      create: {
        username: opts.username,
        email: opts.email,
        passwordHash: await hashOf(opts.password ?? opts.dni),
        firstName: opts.firstName,
        lastName: opts.lastName,
        roleId: roles['STUDENT'].id,
        status: 'ACTIVE',
      },
      update: {
        email: opts.email,
        passwordHash: await hashOf(opts.password ?? opts.dni),
        firstName: opts.firstName,
        lastName: opts.lastName,
        status: 'ACTIVE',
        roleId: roles['STUDENT'].id,
      },
    });
    const student = await prisma.student.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        studentCode: opts.code,
        dni: opts.dni,
        grade: g.grade,
        level: g.level,
        gender: opts.gender,
        birthDate: opts.birthDate ? new Date(opts.birthDate) : undefined,
        status: 'ACTIVE',
      },
      update: {
        studentCode: opts.code,
        dni: opts.dni,
        grade: g.grade,
        level: g.level,
        gender: opts.gender,
        status: 'ACTIVE',
      },
    });
    await prisma.enrollment.upsert({
      where: { studentId_academicYearId: { studentId: student.id, academicYearId: academicYear.id } },
      create: {
        studentId: student.id,
        sectionId: sections[opts.gradeKey].id,
        academicYearId: academicYear.id,
        status: 'ACTIVE',
      },
      update: { sectionId: sections[opts.gradeKey].id, status: 'ACTIVE' },
    });
    return student;
  }

  async function linkParent(studentId: string, parentId: string, isPrimary = true) {
    await prisma.studentParent.upsert({
      where: { studentId_parentId: { studentId, parentId } },
      create: { studentId, parentId, isPrimary },
      update: { isPrimary },
    });
  }

  const luis = await upsertParent({
    username: 'padre',
    email: 'padre@colegio.edu.pe',
    dni: '40111222',
    password: 'Parent123!',
    firstName: 'Luis',
    lastName: 'García',
    relationship: 'Padre',
    occupation: 'Ingeniero',
    phone: '999111222',
  });
  const carmen = await upsertParent({
    username: 'carmen.flores',
    email: 'carmen.flores@colegio.edu.pe',
    dni: '42123456',
    firstName: 'Carmen',
    lastName: 'Flores',
    relationship: 'Madre',
    occupation: 'Médica',
    phone: '999222333',
  });
  const pedro = await upsertParent({
    username: 'pedro.ramos',
    email: 'pedro.ramos@colegio.edu.pe',
    dni: '43234567',
    firstName: 'Pedro',
    lastName: 'Ramos',
    relationship: 'Padre',
    occupation: 'Comerciante',
    phone: '999333444',
  });
  const anaP = await upsertParent({
    username: 'ana.paredes',
    email: 'ana.paredes@colegio.edu.pe',
    dni: '44345678',
    firstName: 'Ana',
    lastName: 'Paredes',
    relationship: 'Madre',
    occupation: 'Docente',
    phone: '999444555',
  });
  const miguel = await upsertParent({
    username: 'miguel.quispe',
    email: 'miguel.quispe@colegio.edu.pe',
    dni: '45456789',
    firstName: 'Miguel',
    lastName: 'Quispe',
    relationship: 'Padre',
    occupation: 'Abogado',
    phone: '999555666',
  });
  const patricia = await upsertParent({
    username: 'patricia.castro',
    email: 'patricia.castro@colegio.edu.pe',
    dni: '46567890',
    firstName: 'Patricia',
    lastName: 'Castro',
    relationship: 'Madre',
    occupation: 'Contadora',
    phone: '999666777',
  });
  const jorge = await upsertParent({
    username: 'jorge.herrera',
    email: 'jorge.herrera@colegio.edu.pe',
    dni: '47678901',
    firstName: 'Jorge',
    lastName: 'Herrera',
    relationship: 'Padre',
    occupation: 'Arquitecto',
    phone: '999777888',
  });

  const ana = await upsertStudent({
    username: 'estudiante',
    email: 'estudiante@colegio.edu.pe',
    dni: '60111222',
    password: 'Student123!',
    code: 'STU-001',
    firstName: 'Ana',
    lastName: 'García',
    gradeKey: '1S',
    gender: 'F',
    birthDate: '2013-05-14',
  });
  const mateo = await upsertStudent({
    username: 's2026001',
    email: 's2026001@colegio.edu.pe',
    dni: '61222333',
    code: 's2026001',
    firstName: 'Mateo',
    lastName: 'Flores',
    gradeKey: '3P',
    gender: 'M',
    birthDate: '2017-03-22',
  });
  const lucia = await upsertStudent({
    username: 's2026002',
    email: 's2026002@colegio.edu.pe',
    dni: '61333444',
    code: 's2026002',
    firstName: 'Lucía',
    lastName: 'Ramos',
    gradeKey: '3P',
    gender: 'F',
    birthDate: '2017-08-09',
  });
  const sofia = await upsertStudent({
    username: 's2026003',
    email: 's2026003@colegio.edu.pe',
    dni: '61444555',
    code: 's2026003',
    firstName: 'Sofía',
    lastName: 'Flores',
    gradeKey: '5P',
    gender: 'F',
    birthDate: '2015-11-02',
  });
  const diegoStu = await upsertStudent({
    username: 's2026004',
    email: 's2026004@colegio.edu.pe',
    dni: '61555666',
    code: 's2026004',
    firstName: 'Diego',
    lastName: 'Paredes',
    gradeKey: '5P',
    gender: 'M',
    birthDate: '2015-01-18',
  });
  const martin = await upsertStudent({
    username: 's2026005',
    email: 's2026005@colegio.edu.pe',
    dni: '61666777',
    code: 's2026005',
    firstName: 'Martín',
    lastName: 'Quispe',
    gradeKey: '1S',
    gender: 'M',
    birthDate: '2013-07-30',
  });
  const vale = await upsertStudent({
    username: 's2026006',
    email: 's2026006@colegio.edu.pe',
    dni: '61777888',
    code: 's2026006',
    firstName: 'Valentina',
    lastName: 'Castro',
    gradeKey: '1S',
    gender: 'F',
    birthDate: '2013-02-11',
  });
  const camila = await upsertStudent({
    username: 's2026007',
    email: 's2026007@colegio.edu.pe',
    dni: '61888999',
    code: 's2026007',
    firstName: 'Camila',
    lastName: 'Herrera',
    gradeKey: '3S',
    gender: 'F',
    birthDate: '2011-09-25',
  });
  const andres = await upsertStudent({
    username: 's2026008',
    email: 's2026008@colegio.edu.pe',
    dni: '61999000',
    code: 's2026008',
    firstName: 'Andrés',
    lastName: 'Herrera',
    gradeKey: '3S',
    gender: 'M',
    birthDate: '2011-04-06',
  });

  await linkParent(ana.id, luis.id);
  await linkParent(mateo.id, carmen.id);
  await linkParent(sofia.id, carmen.id);
  await linkParent(lucia.id, pedro.id);
  await linkParent(diegoStu.id, anaP.id);
  await linkParent(martin.id, miguel.id);
  await linkParent(vale.id, patricia.id);
  await linkParent(camila.id, jorge.id);
  await linkParent(andres.id, jorge.id);

  console.log('✅ Seed completed!');
  console.log('\n📋 Cuentas de prueba (año 2026)');
  console.log('  ADMIN     admin                         / Admin123!');
  console.log('\n  DOCENTES  (usuario o correo / contraseña)');
  console.log('  Carlos Mendoza   profesor | profesor@colegio.edu.pe     / Teacher123!');
  console.log('  Rosa Quispe      rosa.quispe@colegio.edu.pe             / 41222333');
  console.log('  Javier Torres    javier.torres@colegio.edu.pe           / 41333444');
  console.log('  Elena Vargas     elena.vargas@colegio.edu.pe            / 41444555');
  console.log('  Diego Rojas      diego.rojas@colegio.edu.pe             / 41555666');
  console.log('\n  ALUMNOS   (código / DNI = contraseña)');
  console.log('  Ana García       estudiante | STU-001   1ro Secundaria  / Student123!');
  console.log('  Mateo Flores     s2026001               3ro Primaria    / 61222333');
  console.log('  Lucía Ramos      s2026002               3ro Primaria    / 61333444');
  console.log('  Sofía Flores     s2026003               5to Primaria    / 61444555');
  console.log('  Diego Paredes    s2026004               5to Primaria    / 61555666');
  console.log('  Martín Quispe    s2026005               1ro Secundaria  / 61666777');
  console.log('  Valentina Castro s2026006               1ro Secundaria  / 61777888');
  console.log('  Camila Herrera   s2026007               3ro Secundaria  / 61888999');
  console.log('  Andrés Herrera   s2026008               3ro Secundaria  / 61999000');
  console.log('\n  APODERADOS (correo / DNI = contraseña)');
  console.log('  Luis García      padre | padre@colegio.edu.pe           / Parent123!  → Ana');
  console.log('  Carmen Flores    carmen.flores@colegio.edu.pe           / 42123456  → Mateo y Sofía');
  console.log('  Pedro Ramos      pedro.ramos@colegio.edu.pe             / 43234567  → Lucía');
  console.log('  Ana Paredes      ana.paredes@colegio.edu.pe             / 44345678  → Diego');
  console.log('  Miguel Quispe    miguel.quispe@colegio.edu.pe           / 45456789  → Martín');
  console.log('  Patricia Castro  patricia.castro@colegio.edu.pe         / 46567890  → Valentina');
  console.log('  Jorge Herrera    jorge.herrera@colegio.edu.pe           / 47678901  → Camila y Andrés');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
