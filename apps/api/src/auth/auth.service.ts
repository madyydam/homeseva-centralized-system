import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import * as argon2 from 'argon2';
import { prisma } from '@homeseva/db';
import type { SignInRequest, SignInResponse } from '@homeseva/shared';

@Injectable()
export class AuthService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  async signIn(dto: SignInRequest, res: Response): Promise<SignInResponse> {
    if (!dto?.businessSlug || !dto?.roleId || !dto?.password) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const business = await prisma.business.findUnique({
      where: { slug: dto.businessSlug.trim().toLowerCase() },
    });

    if (!business || !business.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const user = await prisma.user.findUnique({
      where: {
        roleId_businessId: {
          roleId: dto.roleId,
          businessId: business.id,
        },
      },
      include: {
        userRoles: {
          include: {
            role: {
              include: { permissions: true },
            },
          },
        },
      },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new UnauthorizedException('Account temporarily locked due to repeated failures. (AUTH-5)');
    }

    let isValid = false;
    try {
      isValid = await argon2.verify(user.passwordHash, dto.password);
    } catch {
      isValid = false;
    }

    if (!isValid) {
      await prisma.$transaction(async (tx) => {
        const fresh = await tx.user.findUnique({
          where: { id: user.id },
          select: { failedAttempts: true, lockedUntil: true },
        });
        const now = Date.now();
        const expired = Boolean(fresh?.lockedUntil && fresh.lockedUntil.getTime() <= now);
        if (expired) {
          await tx.user.update({
            where: { id: user.id },
            data: { failedAttempts: 1, lockedUntil: null },
          });
        } else {
          const inc = await tx.user.update({
            where: { id: user.id },
            data: { failedAttempts: { increment: 1 } },
            select: { failedAttempts: true },
          });
          if (inc.failedAttempts >= 5) {
            await tx.user.update({
              where: { id: user.id },
              data: { lockedUntil: new Date(now + 15 * 60 * 1000) },
            });
          }
        }
      });
      throw new UnauthorizedException('Invalid credentials');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: { failedAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    });

    // Gate full session cookie behind TOTP 2FA when enabled (B21)
    if (user.totpEnabled) {
      return {
        success: true,
        mustChangePass: user.mustChangePass,
        requiresTwoFactor: true,
      };
    }

    const payload = {
      sub: user.id,
      businessId: business.id,
      roleId: user.roleId,
      isSuperAdmin: user.isSuperAdmin,
    };
    const token = this.jwtService.sign(payload);
    const cookieName = this.config.get<string>('AUTH_COOKIE_NAME', 'homeseva_session');
    const parsedMaxAge = Number(this.config.get<string>('AUTH_SESSION_MAX_AGE_SECONDS', '28800'));
    const maxAge = Number.isFinite(parsedMaxAge) && parsedMaxAge > 0 ? parsedMaxAge : 28800;

    res.cookie(cookieName, token, {
      httpOnly: true,
      secure: process.env['NODE_ENV'] === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: maxAge * 1000,
    });

    return {
      success: true,
      mustChangePass: user.mustChangePass,
      requiresTwoFactor: false,
    };
  }
}

