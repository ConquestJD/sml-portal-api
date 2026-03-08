import { Module } from '@nestjs/common';
import { FilesService } from './files.service';
import { R2Service } from './r2.service';

@Module({
  providers: [FilesService, R2Service],
  exports: [FilesService, R2Service],
})
export class FilesModule {}
