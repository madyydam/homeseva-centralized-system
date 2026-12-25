import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { prisma } from '@homeseva/db';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const cookieName = this.config.get<string>('AUTH_COOKIE_NAME', 'homeseva_session');
    const token = request.cookies?.[cookieName];

    if (!token) {
      throw new UnauthorizedException('Authentication session required (AUTH-4)');
    }

    const secret = this.config.get<string>('AUTH_SECRET');
    if (!secret || secret.trim().length < 32) {
      throw new UnauthorizedException('Server authentication configuration error');
    }

    try {
      const payload = await this.jwtService.verifyAsync(token, { secret });
      const user = await prisma.user.findUnique({
        where: { id: payload.sub },
        include: {
          userRoles: {
            include: {
              role: { include: { permissions: true } },
            },
          },
          business: { select: { isActive: true } },
        },
      });
      if (!user || !user.isActive || (user.business && !user.business.isActive)) {
        throw new UnauthorizedException('Account is inactive or revoked');
      }

      const permissions = user.userRoles.flatMap((ur) =>
        ur.role.permissions.map((p) => ({ module: p.module, action: p.action })),
      );
      request['user'] = {
        sub: user.id,
        businessId: user.businessId,
        roleId: user.roleId,
        isSuperAdmin: user.isSuperAdmin,
        permissions,
      };
      return true;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired session');
    }
  }
}

