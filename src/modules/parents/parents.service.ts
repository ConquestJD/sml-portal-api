import { Injectable, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { hashPassword } from '../../common/utils/password.util';
import { CreateParentDto, QueryParentsDto } from './dto/create-parent.dto';
import { buildPaginationMeta, paginationToSkipTake } from '../../common/dtos/pagination.dto';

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
          user: { select: { id: true, email: true, firstName: true, lastName: true, phone: true, status: true } },
          children: { include: { student: { include: { user: { select: { firstName: true, lastName: true } } } } } },
        },
      }),
      this.prisma.parent.count({ where }),
    ]);

    return { success: true, data, meta: buildPaginationMeta(total, Number(page), Number(pageSize)) };
  }

  async create(dto: CreateParentDto) {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) throw new ConflictException('Email already registered');

    const parentRole = await this.prisma.role.findUnique({ where: { name: 'PARENT' } });
    if (!parentRole) throw new BadRequestException('PARENT role not configured');

    const passwordHash = await hashPassword(dto.password);
    await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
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
    });

    // Return Parent as root with user nested — consistent with findOne/findAll
    const parent = await this.prisma.parent.findFirst({
      where: { user: { email: dto.email } },
      include: {
        user: {
          select: {
            id: true,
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

    return parent;
  }

  async findOne(id: string) {
    const parent = await this.prisma.parent.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, email: true, firstName: true, lastName: true, phone: true, status: true } },
        children: {
          include: {
            student: {
              include: {
                user: { select: { firstName: true, lastName: true, email: true } },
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

  async update(id: string, dto: Partial<CreateParentDto>) {
    const parent = await this.prisma.parent.findUnique({ where: { id } });
    if (!parent) throw new NotFoundException('Parent not found');

    const updated = await this.prisma.parent.update({
      where: { id },
      data: {
        ...(dto.relationship && { relationship: dto.relationship }),
        ...(dto.occupation !== undefined && { occupation: dto.occupation }),
      },
    });

    if (dto.firstName || dto.lastName || dto.phone !== undefined) {
      await this.prisma.user.update({
        where: { id: parent.userId },
        data: {
          ...(dto.firstName && { firstName: dto.firstName }),
          ...(dto.lastName && { lastName: dto.lastName }),
          ...(dto.phone !== undefined && { phone: dto.phone }),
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
            user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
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
