import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => {
        const secret = config.get<string>('AUTH_SECRET');
        if (!secret || secret.trim().length < 32) {
          throw new Error('AUTH_SECRET must be configured with at least 32 characters.');
        }
        const parsedMaxAge = Number(config.get<string>('AUTH_SESSION_MAX_AGE_SECONDS', '28800'));
        const maxAgeSeconds = Number.isFinite(parsedMaxAge) && parsedMaxAge > 0 ? parsedMaxAge : 28800;
        return {
          secret,
          signOptions: {
            expiresIn: `${maxAgeSeconds}s`,
          },
        };
      },
      inject: [ConfigService],
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}

