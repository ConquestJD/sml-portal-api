import { BadRequestException, Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { loadVisibleAssignmentIds } from '../student-portal/student-course-access.helper';
import { CreateConversationDto, QueryConversationsDto } from './dto/messaging.dto';

@Injectable()
export class MessagingService {
  constructor(private prisma: PrismaService) {}

  /**
   * Get conversations for a user.
   * Teachers see conversations by courseId (assignmentId).
   * Parents see conversations by childId.
   * Filtering is done by participant lookup.
   */
  async getConversations(userId: string, userRole: string, query: QueryConversationsDto) {
    // Resolve participant identifier based on role
    let participantFilter: any = {};

    if (userRole === 'TEACHER') {
      const teacher = await this.prisma.teacher.findUnique({ where: { userId } });
      if (!teacher) throw new NotFoundException('Teacher not found');
      participantFilter = { some: { teacherId: teacher.id } };
    } else if (userRole === 'PARENT') {
      const parent = await this.prisma.parent.findUnique({ where: { userId } });
      if (!parent) throw new NotFoundException('Parent not found');
      participantFilter = { some: { parentId: parent.id } };
    }

    const where: any = { participants: participantFilter };
    if (query.courseId) where.teacherAssignmentId = query.courseId;

    if (userRole === 'PARENT' && query.childId && String(query.childId).trim() !== '') {
      const childId = String(query.childId).trim();
      const parent = await this.prisma.parent.findUnique({ where: { userId } });
      if (!parent) throw new NotFoundException('Parent not found');
      const link = await this.prisma.studentParent.findUnique({
        where: { studentId_parentId: { studentId: childId, parentId: parent.id } },
      });
      if (!link) return [];

      const student = await this.prisma.student.findUnique({
        where: { id: childId },
        select: { id: true, grade: true, level: true, status: true },
      });
      if (!student) return [];

      const assignmentIds = await loadVisibleAssignmentIds(this.prisma, student);
      if (assignmentIds.length === 0) return [];
      where.teacherAssignmentId = query.courseId
        ? { in: assignmentIds.filter((id) => id === query.courseId) }
        : { in: assignmentIds };
    }

    const conversations = await this.prisma.conversation.findMany({
      where,
      include: {
        participants: {
          include: {
            teacher: { include: { user: { select: { firstName: true, lastName: true, avatarUrl: true } } } },
            parent: { include: { user: { select: { firstName: true, lastName: true, avatarUrl: true } } } },
          },
        },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
        teacherAssignment: { include: { course: true } },
        _count: { select: { messages: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });

    return conversations;
  }

  async getConversation(conversationId: string, userId: string, userRole: string) {
    await this.validateParticipant(conversationId, userId, userRole);

    return this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: {
        participants: {
          include: {
            teacher: { include: { user: { select: { firstName: true, lastName: true, avatarUrl: true } } } },
            parent: { include: { user: { select: { firstName: true, lastName: true, avatarUrl: true } } } },
          },
        },
        messages: {
          include: {
            sender: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
            attachments: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        teacherAssignment: { include: { course: true } },
      },
    });
  }

  async sendMessage(conversationId: string, userId: string, userRole: string, content: string) {
    await this.validateParticipant(conversationId, userId, userRole);

    const message = await this.prisma.message.create({
      data: { conversationId, senderId: userId, content },
      include: { sender: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } } },
    });

    await this.prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });

    return message;
  }

  async markRead(conversationId: string, userId: string, userRole: string) {
    await this.validateParticipant(conversationId, userId, userRole);

    let participantFilter: any = {};
    if (userRole === 'TEACHER') {
      const teacher = await this.prisma.teacher.findUnique({ where: { userId } });
      participantFilter = { conversationId, teacherId: teacher?.id };
    } else if (userRole === 'PARENT') {
      const parent = await this.prisma.parent.findUnique({ where: { userId } });
      participantFilter = { conversationId, parentId: parent?.id };
    }

    const participant = await this.prisma.conversationParticipant.findFirst({ where: participantFilter });
    if (participant) {
      await this.prisma.conversationParticipant.update({
        where: { id: participant.id },
        data: { lastReadAt: new Date() },
      });
    }
    return { message: 'Marked as read' };
  }

  /** Solo entre un profesor y un padre con un hijo en alguno de sus cursos. */
  async createConversation(userId: string, userRole: string, dto: CreateConversationDto) {
    const { teacherId, parentId } = await this.resolveParticipants(userId, userRole, dto);

    const children = await this.prisma.student.findMany({
      where: { parentLinks: { some: { parentId } } },
      select: { id: true, grade: true, level: true, status: true },
    });
    const visible = await Promise.all(children.map((c) => loadVisibleAssignmentIds(this.prisma, c)));
    const shared = await this.prisma.teacherAssignment.findFirst({
      where: {
        teacherId,
        isActive: true,
        AND: [{ id: { in: visible.flat() } }, dto.teacherAssignmentId ? { id: dto.teacherAssignmentId } : {}],
      },
      select: { id: true },
    });
    if (!shared) throw new ForbiddenException('El profesor no dicta ese curso a un hijo del apoderado.');

    return this.prisma.conversation.create({
      data: {
        subject: dto.subject,
        teacherAssignmentId: dto.teacherAssignmentId,
        participants: {
          create: [{ teacherId }, { parentId }],
        },
      },
      include: { participants: true },
    });
  }

  private async resolveParticipants(userId: string, userRole: string, dto: CreateConversationDto) {
    if (userRole === 'PARENT') {
      const parent = await this.prisma.parent.findUnique({ where: { userId } });
      if (!parent) throw new NotFoundException('Parent not found');
      if (!dto.teacherId) throw new BadRequestException('Falta el profesor.');
      return { teacherId: dto.teacherId, parentId: parent.id };
    }
    const teacher = await this.prisma.teacher.findUnique({ where: { userId } });
    if (!teacher) throw new NotFoundException('Teacher not found');
    if (!dto.parentId) throw new BadRequestException('Falta el apoderado.');
    return { teacherId: teacher.id, parentId: dto.parentId };
  }

  private async validateParticipant(conversationId: string, userId: string, userRole: string) {
    let participantWhere: any = { conversationId };

    if (userRole === 'TEACHER') {
      const teacher = await this.prisma.teacher.findUnique({ where: { userId } });
      if (!teacher) throw new ForbiddenException('Access denied');
      participantWhere.teacherId = teacher.id;
    } else if (userRole === 'PARENT') {
      const parent = await this.prisma.parent.findUnique({ where: { userId } });
      if (!parent) throw new ForbiddenException('Access denied');
      participantWhere.parentId = parent.id;
    } else {
      throw new ForbiddenException('Only teachers and parents can access messaging');
    }

    const participant = await this.prisma.conversationParticipant.findFirst({ where: participantWhere });
    if (!participant) throw new ForbiddenException('Not a participant in this conversation');
    return participant;
  }
}
