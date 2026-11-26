import { Module } from '@nestjs/common';
import { ReportMediaService } from './report-media.service';

@Module({
  providers: [ReportMediaService],
  exports: [ReportMediaService],
})
export class StorageModule {}
