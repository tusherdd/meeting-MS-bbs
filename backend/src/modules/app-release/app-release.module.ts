import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvVars } from '../../config/env.validation';
import { AppReleaseController } from './app-release.controller';
import {
  APP_RELEASE_OPTIONS,
  appReleaseOptionsFrom,
} from './app-release.options';
import { AppReleaseService } from './app-release.service';

@Module({
  controllers: [AppReleaseController],
  providers: [
    {
      provide: APP_RELEASE_OPTIONS,
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvVars, true>) =>
        appReleaseOptionsFrom(config),
    },
    AppReleaseService,
  ],
})
export class AppReleaseModule {}
