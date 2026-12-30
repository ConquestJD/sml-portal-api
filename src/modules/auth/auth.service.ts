import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  NotFoundException,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'crypto';
import { RoleName } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../auth/redis.service';
import { R2Service } from '../files/r2.service';
import { hashPassword, verifyPassword } from '../../common/utils/password.util';
import { LoginDto } from './dto/login.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { JwtPayload } from '../../common/decorators/current-user.decorator';
import { normalizeEmail, normalizeUsername } from '../../common/utils/username.util';
import { allocateUsernameFromEmail } from '../../common/utils/user-lookup.util';
import { isInitialLikePassword } from '../../common/utils/initial-password.util';
import { ensureRolesAndPermissions } from './ensure-rbac';
import { ensureInitialAcademicYear } from './ensure-academic-year';

/** Únicas consultas que leen el hash de la contraseña: entrar y cambiarla. */
const WITH_HASH = { include: { role: true }, omit: { passwordHash: false } } as const;

/** Identifica el bloqueo de base de datos que impide crear dos primeros administradores a la vez. */
const FIRST_ADMIN_LOCK = 7_240_501;

@Injectable()
export class AuthService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AuthService.name);
  private readonly REFRESH_PREFIX = 'refresh:';
  /** Con una cuenta que no existe se comprueba este hash, para que tarde lo mismo que con una real. */
  private readonly decoyHash = hashPassword(randomBytes(32).toString('hex'));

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

    await ensureInitialAcademicYear(this.prisma);

    const userCount = await this.prisma.user.count();
    if (userCount > 0) return;

    const email = normalizeEmail(this.config.get<string>('BOOTSTRAP_ADMIN_EMAIL'));
    const password = this.config.get<string>('BOOTSTRAP_ADMIN_PASSWORD')?.trim();
    const firstName = this.config.get<string>('BOOTSTRAP_ADMIN_FIRST_NAME')?.trim();
    const lastName = this.config.get<string>('BOOTSTRAP_ADMIN_LAST_NAME')?.trim();
    if (!email || !password || !firstName || !lastName) {
      this.logger.warn(
        'No hay usuarios. Define las cuatro variables BOOTSTRAP_ADMIN_* y reinicia para crear el primer administrador.',
      );
      return;
    }
    if (password.length < 8) {
      this.logger.error('BOOTSTRAP_ADMIN_PASSWORD debe tener al menos 8 caracteres. No se creó el administrador.');
      return;
    }
    if (await this.createFirstAdmin({ email, password, firstName, lastName })) {
      this.logger.log('Primer administrador creado. Ya puedes quitar las variables BOOTSTRAP_ADMIN_*.');
    }
  }

  async login(dto: LoginDto) {
    const username = normalizeUsername(dto.username);
    const email = normalizeEmail(dto.email);

    if (!username && !email) {
      throw new UnauthorizedException('Invalid credentials');
    }

    let user = username
      ? await this.prisma.user.findUnique({
          where: { username },
          ...WITH_HASH,
        })
      : await this.prisma.user.findUnique({
          where: { email: email! },
          ...WITH_HASH,
        });

    // El estado solo se revela a quien acierta la contraseña; si no, se sabría qué cuentas existen.
    const valid = await verifyPassword(user?.passwordHash ?? (await this.decoyHash), dto.password);
    if (!user || !valid) throw new UnauthorizedException('Invalid credentials');
    if (user.status !== 'ACTIVE')
      throw new UnauthorizedException('Account is disabled');

    // Alcanza a las cuentas creadas antes de que existiera el cambio obligatorio.
    if (!user.mustChangePassword && isInitialLikePassword(dto.password)) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { mustChangePassword: true },
        ...WITH_HASH,
      });
    }

    const tokens = await this.generateTokens(user);

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: this.sanitizeUser(user),
    };
  }

  /** La sesión se cierra en la base de datos, así que vale aunque Redis esté caído. */
  async logout(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    });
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
    const result = await this.r2.uploadPublic(file, `profiles/${userId}`);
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
    if ((payload.tokenVersion ?? 0) !== user.tokenVersion)
      throw new UnauthorizedException('Refresh token expired or revoked');

    const tokens = await this.generateTokens(user);
    return { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, ...WITH_HASH });
    if (!user) throw new NotFoundException('User not found');

    const valid = await verifyPassword(user.passwordHash, dto.currentPassword);
    if (!valid) throw new BadRequestException('Current password is incorrect');
    if (dto.newPassword === dto.currentPassword) {
      throw new BadRequestException('La nueva contraseña debe ser distinta de la actual.');
    }
    if (isInitialLikePassword(dto.currentPassword) && dto.newPassword.includes(dto.currentPassword)) {
      throw new BadRequestException('La nueva contraseña no puede contener la inicial (el DNI).');
    }

    const newHash = await hashPassword(dto.newPassword);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash: newHash, mustChangePassword: false, tokenVersion: { increment: 1 } },
    });
    await this.redis.del(`${this.REFRESH_PREFIX}${userId}`);

    return { message: 'Password changed successfully' };
  }

  private async createFirstAdmin(data: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
  }): Promise<boolean> {
    await ensureRolesAndPermissions(this.prisma);
    const username = await allocateUsernameFromEmail(this.prisma, data.email);
    const passwordHash = await hashPassword(data.password);

    // Dos copias de la API pueden arrancar a la vez: solo la que obtiene el bloqueo primero lo crea.
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${FIRST_ADMIN_LOCK})`;
      if ((await tx.user.count()) > 0) return false;
      await tx.user.create({
        data: {
          username,
          email: data.email,
          passwordHash,
          firstName: data.firstName,
          lastName: data.lastName,
          role: { connect: { name: RoleName.ADMIN } },
          status: 'ACTIVE',
        },
      });
      return true;
    });
  }

  private async generateTokens(user: {
    id: string;
    username: string;
    email: string | null;
    tokenVersion: number;
    role: { name: string };
  }) {
    const payload: JwtPayload = {
      sub: user.id,
      username: user.username,
      email: user.email,
      role: user.role.name,
      tokenVersion: user.tokenVersion,
    };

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
    await this.redis.set(`${this.REFRESH_PREFIX}${user.id}`, hashedRefresh, 7 * 24 * 60 * 60);

    return { accessToken, refreshToken };
  }

  private sanitizeUser(user: any) {
    const { passwordHash, tokenVersion, ...safe } = user;
    return safe;
  }
}
