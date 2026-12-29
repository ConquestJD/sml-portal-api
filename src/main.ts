import { NestFactory, Reflector } from '@nestjs/core';
import { INestApplication, ValidationPipe, VersioningType } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ConfigService } from '@nestjs/config';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/http-exception.filter';
import { ResponseInterceptor } from './common/interceptors/response.interceptor';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  const config = app.get(ConfigService);
  const port = config.get<number>('PORT', 3000);
  const appUrl = config.get<string>('APP_URL', 'http://localhost:3000');

  // Security
  app.use(helmet());
  app.enableCors({
    origin: config.get('CORS_ORIGIN', '*'),
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: true,
  });

  // Versioning & prefix
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });

  // Global guards
  const reflector = app.get(Reflector);
  app.useGlobalGuards(new JwtAuthGuard(reflector), new RolesGuard(reflector));

  // Global pipes
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );

  // Global filters & interceptors
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.useGlobalInterceptors(new ResponseInterceptor());

  // Swagger: describe todas las rutas, así que no se publica en producción
  const showDocs = config.get<string>('NODE_ENV') !== 'production';
  if (showDocs) setupDocs(app, appUrl);

  await app.listen(port);
  console.log(`🚀 Server running on ${appUrl}/api/v1`);
  if (showDocs) console.log(`📚 Swagger docs: ${appUrl}/api/docs`);
}

function setupDocs(app: INestApplication, appUrl: string) {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Portal SML API')
    .setDescription('Backend REST API para portal escolar — single tenant')
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }, 'access-token')
    .addServer(appUrl)
    .addTag('Auth', 'Autenticación y sesión')
    .addTag('Users', 'Gestión de usuarios (ADMIN)')
    .addTag('Roles', 'Roles y permisos (ADMIN)')
    .addTag('Students', 'Gestión de estudiantes (ADMIN)')
    .addTag('Parents', 'Gestión de padres (ADMIN)')
    .addTag('Teachers', 'Gestión de profesores (ADMIN)')
    .addTag('Courses', 'Cursos (ADMIN)')
    .addTag('Academic Years', 'Años académicos (ADMIN)')
    .addTag('Sections', 'Secciones y grados (ADMIN)')
    .addTag('Enrollments', 'Matrículas (ADMIN)')
    .addTag('Teacher Assignments', 'Asignaciones docentes (ADMIN)')
    .addTag('Announcements', 'Comunicados')
    .addTag('Messaging', 'Mensajería')
    .addTag('Teacher Portal', 'Portal del profesor')
    .addTag('Student Portal', 'Portal del estudiante')
    .addTag('Parent Portal', 'Portal del padre')
    .addTag('Dashboards', 'Dashboards por rol')
    .addTag('Reports', 'Reportes (ADMIN)')
    .addTag('Files', 'Archivos y documentos')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: { persistAuthorization: true },
  });
}

bootstrap();
