import { Module } from '@nestjs/common';
import { PushModule } from '../push/push.module';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';

@Module({
  imports: [PushModule], // v1.26: `push` in the health answer
  controllers: [HealthController],
  providers: [HealthService],
})
export class HealthModule {}
