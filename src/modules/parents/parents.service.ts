import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { hashPassword } from '../../common/utils/password.util';
import { generateTemporaryPassword } from '../../common/utils/initial-password.util';
import { CreateParentDto, QueryParentsDto, UpdateParentDto } from './dto/create-parent.dto';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';
import { normalizeEmail } from '../../common/utils/username.util';
import { allocateUsernameFromEmail, assertUsernameAndEmailAvailable } from '../../common/utils/user-lookup.util';

@Injectable()
export class ParentsService {
  constructor(private prisma: PrismaService) {}

  async findAll(query: QueryParentsDto) {
    const { page = 1, pageSize = 20, search, status } = query;
    const { skip, take } = paginationToSkipTake(Number(page), Number(pageSize));

    const where: any = {};
    if (search) {
      where.user = {
        OR: [
          { username: { contains: search, mode: 'insensitive' } },
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      };
    }
    if (status) where.user = { ...where.user, status };

    const [data, total] = await Promise.all([
      this.prisma.parent.findMany({
        where,
        skip,
        take,
        include: {
          user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true } },
          children: { include: { student: { include: { user: { select: { username: true, firstName: true, lastName: true } } } } } },
        },
      }),
      this.prisma.parent.count({ where }),
    ]);

    return { success: true, data, meta: buildPaginationMeta(total, Number(page), Number(pageSize)) };
  }

  async create(dto: CreateParentDto) {
    const email = normalizeEmail(dto.email);
    if (!email) {
      throw new BadRequestException('El correo es obligatorio: es el usuario de acceso al portal.');
    }

    const parentRole = await this.prisma.role.findUnique({ where: { name: 'PARENT' } });
    if (!parentRole) throw new BadRequestException('PARENT role not configured');

    const username = await allocateUsernameFromEmail(this.prisma, email);
    await assertUsernameAndEmailAvailable(this.prisma, username, email);

    const tempPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(tempPassword);
    const created = await this.prisma.user.create({
      data: {
        username,
        email,
        passwordHash,
        mustChangePassword: true,
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        roleId: parentRole.id,
        parent: {
          create: {
            relationship: dto.relationship,
            occupation: dto.occupation,
          },
        },
      },
      include: { parent: true },
    });

    const parent = await this.prisma.parent.findUnique({
      where: { id: created.parent!.id },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            firstName: true,
            lastName: true,
            phone: true,
            status: true,
          },
        },
        children: true,
      },
    });

    return { ...parent, tempPassword };
  }

  async findOne(id: string) {
    const parent = await this.prisma.parent.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, username: true, email: true, firstName: true, lastName: true, phone: true, status: true } },
        children: {
          include: {
            student: {
              include: {
                user: { select: { username: true, firstName: true, lastName: true, email: true } },
                enrollments: { where: { status: 'ACTIVE' }, include: { section: true }, take: 1 },
              },
            },
          },
        },
      },
    });
    if (!parent) throw new NotFoundException('Parent not found');
    return parent;
  }

  async update(id: string, dto: UpdateParentDto) {
    const parent = await this.prisma.parent.findUnique({ where: { id } });
    if (!parent) throw new NotFoundException('Parent not found');

    const updated = await this.prisma.parent.update({
      where: { id },
      data: {
        ...(dto.relationship && { relationship: dto.relationship }),
        ...(dto.occupation !== undefined && { occupation: dto.occupation }),
      },
    });

    if (dto.firstName || dto.lastName || dto.phone !== undefined || dto.email) {
      const email = dto.email ? normalizeEmail(dto.email) : undefined;
      if (email) {
        const taken = await this.prisma.user.findFirst({
          where: { email, NOT: { id: parent.userId } },
        });
        if (taken) throw new ConflictException('Email already registered');
      }
      await this.prisma.user.update({
        where: { id: parent.userId },
        data: {
          ...(dto.firstName && { firstName: dto.firstName }),
          ...(dto.lastName && { lastName: dto.lastName }),
          ...(dto.phone !== undefined && { phone: dto.phone }),
          ...(email && { email }),
        },
      });
    }
    return updated;
  }

  async getChildren(id: string) {
    const parent = await this.prisma.parent.findUnique({ where: { id } });
    if (!parent) throw new NotFoundException('Parent not found');

    return this.prisma.studentParent.findMany({
      where: { parentId: id },
      include: {
        student: {
          include: {
            user: { select: { username: true, firstName: true, lastName: true, email: true, avatarUrl: true } },
            enrollments: { where: { status: 'ACTIVE' }, include: { section: true, academicYear: true }, take: 1 },
          },
        },
      },
    });
  }

  async getPayments(id: string) {
    const parent = await this.prisma.parent.findUnique({ where: { id } });
    if (!parent) throw new NotFoundException('Parent not found');

    return this.prisma.payment.findMany({
      where: { parentId: id },
      orderBy: { createdAt: 'desc' },
    });
  }
}
