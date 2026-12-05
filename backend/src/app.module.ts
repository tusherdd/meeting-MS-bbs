import { Module } from '@nestjs/common';
import { ConditionalModule, ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule, seconds } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { GuestsModule } from './modules/guests/guests.module';
import { RequestIdHeaderInterceptor } from './common/interceptors/request-id-header.interceptor';
import { MessageLanguageInterceptor } from './common/interceptors/message-language.interceptor';
import { ShutdownLogger } from './common/shutdown-logger';
import { ThrottleIdentity } from './common/throttling/throttle-identity';
import type { AppRequest } from './common/types/auth-user';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { OriginGuard } from './common/guards/origin.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { EnvVars, validateEnv } from './config/env.validation';
import { buildDataSourceOptions } from './database/typeorm-options';
import { AdminModule } from './modules/admin/admin.module';
import { AppReleaseModule } from './modules/app-release/app-release.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { ChangeRequestsModule } from './modules/change-requests/change-requests.module';
import { DesignationsModule } from './modules/designations/designations.module';
import { HealthModule } from './modules/health/health.module';
import { MailModule } from './modules/mail/mail.module';
import { DecisionsModule } from './modules/decisions/decisions.module';
import { NoticesModule } from './modules/notices/notices.module';
import { NoticeExtractModule } from './modules/notice-extract/notice-extract.module';
import { SettingsModule } from './modules/settings/settings.module';
import { StorageModule } from './modules/storage/storage.module';
import { AttachmentsModule } from './modules/attachments/attachments.module';
import { MeetingsModule } from './modules/meetings/meetings.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ProfileModule } from './modules/profile/profile.module';
import { ReportsModule } from './modules/reports/reports.module';
import { UsersModule } from './modules/users/users.module';
import { WingsModule } from './modules/wings/wings.module';
import { TestHooksModule } from './modules/test-hooks/test-hooks.module';
import { testHooksEnabled } from './modules/test-hooks/test-hooks.guard';

@Module({
  imports: [
    // Loads backend/.env and validates it; the app refuses to start on any error.
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),

    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvVars, true>) =>
        buildDataSourceOptions({
          NODE_ENV: config.get('NODE_ENV', { infer: true }),
          DB_HOST: config.get('DB_HOST', { infer: true }),
          DB_PORT: config.get('DB_PORT', { infer: true }),
          DB_USER: config.get('DB_USER', { infer: true }),
          DB_PASSWORD: config.get('DB_PASSWORD', { infer: true }),
          DB_NAME: config.get('DB_NAME', { infer: true }),
          DB_POOL_MAX: config.get('DB_POOL_MAX', { infer: true }),
          DB_CONNECTION_TIMEOUT_MS: config.get('DB_CONNECTION_TIMEOUT_MS', {
            infer: true,
          }),
          DB_IDLE_TIMEOUT_MS: config.get('DB_IDLE_TIMEOUT_MS', { infer: true }),
        }),
    }),

    // Global rate limit per minute (SPEC.md §9.7): logged-in requests per user id
    // (THROTTLE_USER_LIMIT, 300), everything else per client IP (THROTTLE_LIMIT, 100).
    // Login and password routes keep their stricter per-IP limits (@ThrottleByIp, auth.constants).
    // Skipped under NODE_ENV=test so e2e tests can log in many times.
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<EnvVars, true>) => {
        const identity = new ThrottleIdentity(
          config.get('JWT_ACCESS_SECRET', { infer: true }),
          {
            perIp: config.get('THROTTLE_LIMIT', { infer: true }),
            perUser: config.get('THROTTLE_USER_LIMIT', { infer: true }),
          },
        );
        return {
          throttlers: [
            {
              name: 'default',
              ttl: seconds(60),
              limit: (context) => identity.limitFor(context),
            },
          ],
          getTracker: (req, context) =>
            identity.trackerFor(req as AppRequest, context),
          skipIf: () => config.get('NODE_ENV', { infer: true }) === 'test',
          errorMessage:
            'অনেক বেশি অনুরোধ পাঠানো হয়েছে। কিছুক্ষণ অপেক্ষা করে আবার চেষ্টা করুন।',
        };
      },
    }),

    // Cron jobs (mail worker every minute, daily outbox cleanup).
    ScheduleModule.forRoot(),

    AuditModule,
    // Test-only routes (v1.6): never loaded in production (test-hooks.guard.ts).
    ConditionalModule.registerWhen(TestHooksModule, (env) =>
      testHooksEnabled(env),
    ),
    MailModule,
    NotificationsModule,
    AuthModule,
    UsersModule,
    DesignationsModule,
    WingsModule,
    ProfileModule,
    ChangeRequestsModule,
    GuestsModule,
    MeetingsModule,
    DecisionsModule,
    NoticesModule,
    NoticeExtractModule,
    AttachmentsModule,
    ReportsModule,
    AdminModule,
    SettingsModule,
    StorageModule,
    AppReleaseModule,
    HealthModule,
  ],
  providers: [
    // Global guards run in this order: rate limit → CSRF origin → login → role.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: MessageLanguageInterceptor },
    // v1.24: X-Request-Id on success responses only for a SUPER_ADMIN.
    { provide: APP_INTERCEPTOR, useClass: RequestIdHeaderInterceptor },
    ShutdownLogger,
  ],
})
export class AppModule {}
