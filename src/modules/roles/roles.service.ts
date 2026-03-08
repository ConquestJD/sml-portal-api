import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { UpdateRoleDto } from './dto/update-role.dto';

@Injectable()
export class RolesService {
  constructor(private prisma: PrismaService) {}

  async findAll() {
    return this.prisma.role.findMany({
      include: {
        permissions: { include: { permission: true } },
        _count: { select: { users: true } },
      },
    });
  }

  async update(id: string, dto: UpdateRoleDto) {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) throw new NotFoundException('Role not found');

    if (dto.permissions) {
      // Resolve permission IDs by action strings
      const permissions = await this.prisma.permission.findMany({
        where: { action: { in: dto.permissions } },
      });

      // Replace existing permissions
      await this.prisma.rolePermission.deleteMany({ where: { roleId: id } });
      await this.prisma.rolePermission.createMany({
        data: permissions.map((p) => ({ roleId: id, permissionId: p.id })),
        skipDuplicates: true,
      });
    }

    return this.prisma.role.update({
      where: { id },
      data: { description: dto.description },
      include: { permissions: { include: { permission: true } } },
    });
  }
}
