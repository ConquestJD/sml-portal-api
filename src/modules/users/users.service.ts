import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { QueryUsersDto } from './dto/query-users.dto';
import { hashPassword } from '../../common/utils/password.util';
import { generateTemporaryPassword } from '../../common/utils/initial-password.util';
import {
  buildPaginationMeta,
  paginationToSkipTake,
} from '../../common/dtos/pagination.dto';
import { UserStatus } from '@prisma/client';
import { normalizeEmail } from '../../common/utils/username.util';
import { allocateUsernameFromEmail, assertUsernameAndEmailAvailable } from '../../common/utils/user-lookup.util';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryUsersDto) {
    const { page, pageSize, role, status, search } = query;
    const { skip, take } = paginationToSkipTake(page, pageSize);

    const where: any = {};
    if (role) where.role = { name: role };
    if (status) where.status = status;
    if (search) {
      where.OR = [
        { username: { contains: search, mode: 'insensitive' } },
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take,
        include: { role: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      success: true,
      data: data.map(this.sanitize),
      meta: buildPaginationMeta(total, page, pageSize),
    };
  }

  async create(dto: CreateUserDto) {
    const email = normalizeEmail(dto.email);
    if (!email) {
      throw new BadRequestException('El correo es obligatorio: es el usuario de acceso al portal.');
    }

    const role = await this.prisma.role.findUnique({ where: { name: dto.role } });
    if (!role) throw new BadRequestException(`Role ${dto.role} not found`);

    const username = await allocateUsernameFromEmail(this.prisma, email);
    await assertUsernameAndEmailAvailable(this.prisma, username, email);

    const tempPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(tempPassword);
    const user = await this.prisma.user.create({
      data: {
        username,
        email,
        passwordHash,
        mustChangePassword: true,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        roleId: role.id,
      },
      include: { role: true },
    });

    // Se muestra una sola vez: en la base solo queda el hash.
    return { ...this.sanitize(user), tempPassword };
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: { role: true },
    });
    if (!user) throw new NotFoundException('User not found');
    return this.sanitize(user);
  }

  async update(id: string, dto: UpdateUserDto) {
    await this.findOne(id);

    let roleId: string | undefined;
    if (dto.role) {
      const role = await this.prisma.role.findUnique({ where: { name: dto.role } });
      if (!role) throw new BadRequestException(`Role ${dto.role} not found`);
      roleId = role.id;
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.firstName && { firstName: dto.firstName }),
        ...(dto.lastName && { lastName: dto.lastName }),
        ...(dto.phone !== undefined && { phone: dto.phone }),
        ...(roleId && { roleId }),
      },
      include: { role: true },
    });
    return this.sanitize(updated);
  }

  async updateStatus(id: string, status: UserStatus) {
    await this.findOne(id);
    const updated = await this.prisma.user.update({
      where: { id },
      data: { status },
      include: { role: true },
    });
    return this.sanitize(updated);
  }

  async resetPassword(id: string) {
    await this.findOne(id);
    const tempPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(tempPassword);
    await this.prisma.user.update({
      where: { id },
      // tokenVersion cierra las sesiones que ya estuvieran abiertas.
      data: { passwordHash, mustChangePassword: true, tokenVersion: { increment: 1 } },
    });
    return {
      message: 'Contraseña temporal creada. Entrégasela al usuario: tendrá que cambiarla al entrar.',
      tempPassword,
    };
  }

  private sanitize(user: any) {
    const { passwordHash, tokenVersion, ...safe } = user;
    return safe;
  }
}
