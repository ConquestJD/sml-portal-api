import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { RoleName } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../auth/redis.service';
import { R2Service } from '../files/r2.service';
import { hashPassword, verifyPassword } from '../../common/utils/password.util';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { BootstrapDto } from './dto/bootstrap.dto';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { normalizeEmail, normalizeUsername } from '../../common/utils/username.util';
import { allocateUsernameFromEmail } from '../../common/utils/user-lookup.util';
import { ensureRolesAndPermissions } from './ensure-rbac';
import { ensureDefaultAcademicYear } from './ensure-academic-year';

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);
  private readonly REFRESH_PREFIX = 'refresh:';

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private config: ConfigService,
    private redis: RedisService,
    private r2: R2Service,
  ) {}

  async onApplicationBootstrap() {
    const roleCount = await this.prisma.role.count();
    if (roleCount === 0) {
      this.logger.log('Base vacía: creando roles y permisos');
      await ensureRolesAndPermissions(this.prisma);
    }

    await ensureDefaultAcademicYear(this.prisma);

    const userCount = await this.prisma.user.count();
    if (userCount > 0) return;

    const email = normalizeEmail(this.config.get<string>('BOOTSTRAP_ADMIN_EMAIL'));
    const password = this.config.get<string>('BOOTSTRAP_ADMIN_PASSWORD')?.trim();
    const firstName = this.config.get<string>('BOOTSTRAP_ADMIN_FIRST_NAME')?.trim();
    const lastName = this.config.get<string>('BOOTSTRAP_ADMIN_LAST_NAME')?.trim();
    if (!email || !password || !firstName || !lastName) {
      this.logger.warn(
        'No hay usuarios. Crea el primer admin con POST /auth/bootstrap o variables BOOTSTRAP_ADMIN_*',
      );
      return;
    }
    await this.createFirstAdmin({ email, password, firstName, lastName });
    this.logger.log(`Primer administrador creado: ${email}`);
  }

  async bootstrapStatus() {
    const users = await this.prisma.user.count();
    return { initialized: users > 0 };
  }

  async bootstrapFirstAdmin(dto: BootstrapDto) {
    const users = await this.prisma.user.count();
    if (users > 0) {
      throw new ForbiddenException('El portal ya está inicializado');
    }
    const email = normalizeEmail(dto.email);
    if (!email) throw new BadRequestException('El correo es obligatorio');
    return this.createFirstAdmin({
      email,
      password: dto.password,
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      phone: dto.phone,
    });
  }

  async login(dto: LoginDto) {
    const username = normalizeUsername(dto.username);
    const email = normalizeEmail(dto.email);

    if (!username && !email) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const user = username
      ? await this.prisma.user.findUnique({
          where: { username },
          include: { role: true },
        })
      : await this.prisma.user.findUnique({
          where: { email: email! },
          include: { role: true },
        });

    if (!user) throw new UnauthorizedException('Invalid credentials');
    if (user.status !== 'ACTIVE')
      throw new UnauthorizedException('Account is disabled');

    const valid = await verifyPassword(user.passwordHash, dto.password);
    if (!valid) throw new UnauthorizedException('Invalid credentials');

    const tokens = await this.generateTokens(user.id, user.username, user.email, user.role.name);

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: this.sanitizeUser(user),
    };
  }

  async logout(userId: string) {
    await this.redis.del(`${this.REFRESH_PREFIX}${userId}`);
    return { message: 'Logged out successfully' };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    if (!user) throw new NotFoundException('User not found');
    return this.sanitizeUser(user);
  }

  async uploadProfilePhoto(userId: string, file: Express.Multer.File) {
    if (!file) throw new BadRequestException('Debes adjuntar una foto');
    const okType = /^image\/(jpeg|png|webp)$/i.test(file.mimetype);
    const okName = /\.(jpe?g|png|webp)$/i.test(file.originalname ?? '');
    if (!okType && !okName) {
      throw new BadRequestException('Usa una imagen JPG, PNG o WebP');
    }
    const result = await this.r2.upload(file, `profiles/${userId}`);
    await this.prisma.user.update({ where: { id: userId }, data: { avatarUrl: result.url } });
    return { avatarUrl: result.url };
  }

  async refreshToken(dto: RefreshTokenDto) {
    let payload: JwtPayload;
    try {
      payload = this.jwtService.verify<JwtPayload>(dto.refreshToken, {
        secret: this.config.get<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const stored = await this.redis.get(`${this.REFRESH_PREFIX}${payload.sub}`);
    if (!stored) throw new UnauthorizedException('Refresh token expired or revoked');

    const storedHash = await verifyPassword(stored, dto.refreshToken);
    if (!storedHash) throw new UnauthorizedException('Refresh token mismatch');

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { role: true },
    });
    if (!user || user.status !== 'ACTIVE')
      throw new UnauthorizedException('User not found or inactive');

    const tokens = await this.generateTokens(user.id, user.username, user.email, user.role.name);
    return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');

    const valid = await verifyPassword(user.passwordHash, dto.currentPassword);
    if (!valid) throw new BadRequestException('Current password is incorrect');

    const newHash = await hashPassword(dto.newPassword);
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: newHash } });
    await this.redis.del(`${this.REFRESH_PREFIX}${userId}`);

    return { message: 'Password changed successfully' };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const username = normalizeUsername(dto.username);
    const email = normalizeEmail(dto.email);

    if (!username && !email) {
      return { message: 'If the account exists, a reset link was sent' };
    }

    const user = username
      ? await this.prisma.user.findUnique({ where: { username } })
      : await this.prisma.user.findUnique({ where: { email: email! } });

    // Always return success to avoid account enumeration cuando se recibe email.
    if (!user) return { message: 'If the account exists, a reset link was sent' };

    // Si el usuario no tiene email configurado, no hay a dónde mandar el correo.
    if (!user.email) {
      throw new BadRequestException(
        'This account has no email configured. Please contact your administrator to reset it from the admin panel.',
      );
    }

    // TODO: Generate password-reset token, store in Redis with TTL, send email
    this.logger.log(`Password reset requested for user=${user.username} email=${user.email}`);

    return { message: 'If the account exists, a reset link was sent' };
  }

  private async createFirstAdmin(data: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    phone?: string;
  }) {
    await ensureRolesAndPermissions(this.prisma);
    const adminRole = await this.prisma.role.findUnique({ where: { name: RoleName.ADMIN } });
    if (!adminRole) throw new BadRequestException('No se pudo crear el rol ADMIN');

    const username = await allocateUsernameFromEmail(this.prisma, data.email);
    const passwordHash = await hashPassword(data.password);
    const user = await this.prisma.user.create({
      data: {
        username,
        email: data.email,
        passwordHash,
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone,
        roleId: adminRole.id,
        status: 'ACTIVE',
      },
      include: { role: true },
    });
    return this.sanitizeUser(user);
  }

  private async generateTokens(
    userId: string,
    username: string,
    email: string | null,
    role: string,
  ) {
    const payload: JwtPayload = { sub: userId, username, email, role };

    const accessExpires = this.config.get<string>('JWT_ACCESS_EXPIRES_IN', '15m');
    const refreshExpires = this.config.get<string>('JWT_REFRESH_EXPIRES_IN', '7d');

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload as object, {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
        expiresIn: accessExpires as any,
      }),
      this.jwtService.signAsync(payload as object, {
        secret: this.config.get<string>('JWT_REFRESH_SECRET'),
        expiresIn: refreshExpires as any,
      }),
    ]);

    const hashedRefresh = await hashPassword(refreshToken);
    await this.redis.set(`${this.REFRESH_PREFIX}${userId}`, hashedRefresh, 7 * 24 * 60 * 60);

    return { accessToken, refreshToken };
  }

  private sanitizeUser(user: any) {
    const { passwordHash, ...safe } = user;
    return safe;
  }
}
