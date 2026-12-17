import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

import type { UserRole } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser, IS_PUBLIC_KEY, ROLES_KEY } from './auth.decorators';

type JwtPayload = { phone: string; role: UserRole; sub: string };

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    const request = context.switchToHttp().getRequest<Request>();
    const token = this.readToken(request);

    // Route công khai vẫn giải mã token nếu có, để endpoint biết ai đang xem.
    if (token) {
      const payload = await this.jwtService
        .verifyAsync<JwtPayload>(token)
        .catch(() => null);

      // Đọc lại từ DB thay vì tin token 7 ngày: tài khoản bị khoá hay bị đổi vai trò có hiệu lực ngay.
      const account = payload
        ? await this.prisma.user.findUnique({
            select: { id: true, phone: true, role: true, status: true },
            where: { id: payload.sub },
          })
        : null;

      if (account?.status === 'ACTIVE') {
        (request as Request & { user?: AuthUser }).user = {
          id: account.id,
          phone: account.phone,
          role: account.role,
        };
      } else if (!isPublic) {
        throw new UnauthorizedException(
          account ? 'Tài khoản đang bị khoá' : 'Phiên đăng nhập đã hết hạn',
        );
      }
    }

    if (isPublic) return true;

    const user = (request as Request & { user?: AuthUser }).user;
    if (!user) throw new UnauthorizedException('Bạn cần đăng nhập để tiếp tục');

    const roles = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (roles?.length && !roles.includes(user.role)) {
      throw new ForbiddenException('Tài khoản không có quyền truy cập');
    }

    return true;
  }

  private readToken(request: Request): string | null {
    const header = request.headers.authorization;
    if (!header) return null;

    const [scheme, value] = header.split(' ');
    return scheme?.toLowerCase() === 'bearer' && value ? value : null;
  }
}
