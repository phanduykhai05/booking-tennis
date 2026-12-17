import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { compare, hash } from 'bcryptjs';
import { randomInt } from 'node:crypto';

import { userStatusToApi } from '../../common/api-mapping';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { User } from '../../generated/prisma/client';
import {
  ForgotPasswordDto,
  LoginDto,
  RegisterDto,
  ResetPasswordDto,
} from './dto/auth.dto';

const resetCodeTtlMinutes = 15;
/** Nhập sai mã quá số lần này thì mã bị huỷ, phải xin mã mới. */
const maxResetAttempts = 5;
/** Khoảng chờ tối thiểu giữa hai lần xin mã của cùng một tài khoản. */
const resetCooldownMs = 60 * 1000;
const maxFailedLogins = 5;
const loginLockMinutes = 15;

const tooManyRequests = (message: string) =>
  new HttpException(message, HttpStatus.TOO_MANY_REQUESTS);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findFirst({
      where: {
        OR: [
          { phone: dto.phone },
          ...(dto.email ? [{ email: dto.email }] : []),
        ],
      },
    });

    if (existing) {
      throw new ConflictException('Số điện thoại hoặc email đã được đăng ký');
    }

    const user = await this.prisma.user.create({
      data: {
        email: dto.email ?? null,
        fullName: dto.fullName,
        passwordHash: await hash(dto.password, 10),
        phone: dto.phone,
      },
    });

    return this.buildSession(user);
  }

  async login(dto: LoginDto) {
    if (!dto.phone && !dto.email) {
      throw new BadRequestException(
        'Cần số điện thoại hoặc email để đăng nhập',
      );
    }

    const user = await this.prisma.user.findFirst({
      where: dto.phone ? { phone: dto.phone } : { email: dto.email },
    });

    if (user) await this.reserveLoginAttempt(user.id);

    if (!user || !(await compare(dto.password, user.passwordHash))) {
      throw new UnauthorizedException('Thông tin đăng nhập không đúng');
    }

    if (user.status === 'INACTIVE') {
      throw new UnauthorizedException('Tài khoản đang bị khoá');
    }

    await this.prisma.user.update({
      data: { failedLogins: 0 },
      where: { id: user.id },
    });

    return this.buildSession(user);
  }

  /**
   * Giữ một lượt thử bằng một câu UPDATE có điều kiện TRƯỚC khi so mật khẩu, nên gửi song song
   * nhiều request cũng chỉ thử được `maxFailedLogins` lần rồi bị khoá `loginLockMinutes` phút.
   */
  private async reserveLoginAttempt(userId: string) {
    const now = new Date();
    const notLocked = {
      OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
    };

    const { count } = await this.prisma.user.updateMany({
      data: { failedLogins: { increment: 1 } },
      where: {
        failedLogins: { lt: maxFailedLogins },
        id: userId,
        ...notLocked,
      },
    });

    if (count > 0) return;

    // Hết lượt: bắt đầu khoá (đang khoá thì giữ nguyên hạn cũ) và đặt lại bộ đếm cho lần sau.
    await this.prisma.user.updateMany({
      data: {
        failedLogins: 0,
        lockedUntil: new Date(now.getTime() + loginLockMinutes * 60 * 1000),
      },
      where: { id: userId, ...notLocked },
    });

    throw tooManyRequests(
      `Đăng nhập sai quá nhiều lần, vui lòng thử lại sau ${loginLockMinutes} phút`,
    );
  }

  /**
   * Chưa nối SMS/email nên mã chỉ ghi vào log server (`pm2 logs tennishub-api`),
   * tuyệt đối không trả về response: ai biết SĐT cũng sẽ đọc được mã và chiếm tài khoản.
   */
  async forgotPassword(dto: ForgotPasswordDto) {
    if (!dto.phone && !dto.email) {
      throw new BadRequestException(
        'Cần số điện thoại hoặc email để khôi phục',
      );
    }

    const user = await this.prisma.user.findFirst({
      where: dto.phone ? { phone: dto.phone } : { email: dto.email },
    });

    if (!user) throw new NotFoundException('Không tìm thấy tài khoản');

    const latest = await this.prisma.passwordReset.findFirst({
      orderBy: { createdAt: 'desc' },
      where: { userId: user.id },
    });

    if (latest && Date.now() - latest.createdAt.getTime() < resetCooldownMs) {
      throw tooManyRequests('Vui lòng đợi 1 phút trước khi xin mã mới');
    }

    const code = randomInt(100000, 1000000).toString();
    const now = new Date();

    // Chỉ mã mới nhất còn hiệu lực, nên xin mã liên tục không tăng được cơ hội đoán trúng.
    await this.prisma.$transaction([
      this.prisma.passwordReset.updateMany({
        data: { usedAt: now },
        where: { usedAt: null, userId: user.id },
      }),
      this.prisma.passwordReset.create({
        data: {
          code,
          expiresAt: new Date(now.getTime() + resetCodeTtlMinutes * 60 * 1000),
          userId: user.id,
        },
      }),
    ]);

    this.logger.log(`Mã khôi phục cho tài khoản ${user.phone}: ${code}`);

    return {
      expiresInMinutes: resetCodeTtlMinutes,
      sentTo: dto.phone ?? dto.email ?? '',
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const user = await this.prisma.user.findFirst({
      where: { OR: [{ phone: dto.account }, { email: dto.account }] },
    });

    if (!user) throw new NotFoundException('Không tìm thấy tài khoản');

    const reset = await this.prisma.passwordReset.findFirst({
      orderBy: { createdAt: 'desc' },
      where: { usedAt: null, userId: user.id },
    });

    // Giữ một lượt thử trước khi so mã: gửi song song cũng không vượt quá `maxResetAttempts`.
    const reserved =
      reset !== null && reset.expiresAt.getTime() >= Date.now()
        ? await this.prisma.passwordReset.updateMany({
            data: { attempts: { increment: 1 } },
            where: { attempts: { lt: maxResetAttempts }, id: reset.id },
          })
        : { count: 0 };

    if (reserved.count === 0 || reset?.code !== dto.code) {
      throw new BadRequestException('Mã xác thực không đúng hoặc đã hết hạn');
    }

    await this.prisma.$transaction([
      this.prisma.passwordReset.update({
        data: { usedAt: new Date() },
        where: { id: reset.id },
      }),
      this.prisma.user.update({
        data: { passwordHash: await hash(dto.password, 10) },
        where: { id: user.id },
      }),
    ]);

    return { success: true };
  }

  async profile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Không tìm thấy tài khoản');

    return this.toProfile(user);
  }

  toProfile(user: User) {
    return {
      avatarInitial: user.fullName.trim().slice(0, 1).toLowerCase(),
      birthYear: user.birthYear,
      email: user.email,
      fullName: user.fullName,
      gender: user.gender,
      heightCm: user.heightCm,
      id: user.id,
      joinedAt: user.createdAt.toISOString().slice(0, 10),
      note: user.note,
      phone: user.phone,
      role: user.role === 'ADMIN' ? 'admin' : 'user',
      status: userStatusToApi[user.status],
      weightKg: user.weightKg,
    };
  }

  private async buildSession(user: User) {
    const token = await this.jwtService.signAsync({
      phone: user.phone,
      role: user.role,
      sub: user.id,
    });

    return { token, user: this.toProfile(user) };
  }
}
