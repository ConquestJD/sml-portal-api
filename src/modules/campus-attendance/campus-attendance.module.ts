import { Module } from '@nestjs/common';
import { CampusAttendanceController } from './campus-attendance.controller';
import { CampusAttendanceService } from './campus-attendance.service';

@Module({
  controllers: [CampusAttendanceController],
  providers: [CampusAttendanceService],
})
export class CampusAttendanceModule {}
