import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { LOGIN_THROTTLING } from './modules/auth/login-throttling';
import { LoginThrottlerStorage } from './modules/auth/login-throttler.storage';
import { RedisService } from './modules/auth/redis.service';
import { validateEnv } from './config/validate-env';
import { UsersModule } from './modules/users/users.module';
import { RolesModule } from './modules/roles/roles.module';
import { FilesModule } from './modules/files/files.module';
import { limitUploadSize } from './modules/files/uploads';
import { StudentsModule } from './modules/students/students.module';
import { ParentsModule } from './modules/parents/parents.module';
import { TeachersModule } from './modules/teachers/teachers.module';
import { CoursesModule } from './modules/courses/courses.module';
import { SectionsModule } from './modules/sections/sections.module';
import { AcademicYearsModule } from './modules/academic-years/academic-years.module';
import { EnrollmentsModule } from './modules/enrollments/enrollments.module';
import { TeacherAssignmentsModule } from './modules/teacher-assignments/teacher-assignments.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { MessagingModule } from './modules/messaging/messaging.module';
import { DashboardsModule } from './modules/dashboards/dashboards.module';
import { ReportsModule } from './modules/reports/reports.module';
import { SettingsModule } from './modules/settings/settings.module';
import { TeacherPortalModule } from './modules/teacher-portal/teacher-portal.module';
import { StudentPortalModule } from './modules/student-portal/student-portal.module';
import { ParentPortalModule } from './modules/parent-portal/parent-portal.module';
import { CampusAttendanceModule } from './modules/campus-attendance/campus-attendance.module';

@Module({
  controllers: [AppController],
  providers: [AppService],
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    ThrottlerModule.forRootAsync({
      imports: [AuthModule],
      inject: [RedisService],
      useFactory: (redis: RedisService) => ({
        ...LOGIN_THROTTLING,
        storage: new LoginThrottlerStorage(redis),
      }),
    }),
    PrismaModule,
    AuthModule,
    UsersModule,
    RolesModule,
    FilesModule,
    StudentsModule,
    ParentsModule,
    TeachersModule,
    CoursesModule,
    SectionsModule,
    AcademicYearsModule,
    EnrollmentsModule,
    TeacherAssignmentsModule,
    AnnouncementsModule,
    MessagingModule,
    DashboardsModule,
    ReportsModule,
    SettingsModule,
    TeacherPortalModule,
    StudentPortalModule,
    ParentPortalModule,
    CampusAttendanceModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(limitUploadSize).forRoutes('{*ruta}');
  }
}
