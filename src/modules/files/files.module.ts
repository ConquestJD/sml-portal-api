import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { FilesService } from './files.service';
import { R2Service } from './r2.service';
import { SignedFileUrlInterceptor } from './signed-file-url.interceptor';

@Module({
  providers: [
    FilesService,
    R2Service,
    { provide: APP_INTERCEPTOR, useClass: SignedFileUrlInterceptor },
  ],
  exports: [FilesService, R2Service],
})
export class FilesModule {}
