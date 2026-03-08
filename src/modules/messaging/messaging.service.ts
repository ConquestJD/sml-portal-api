import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class MessagingService {
  constructor(private prisma: PrismaService) {}

  /**
   * Get conversations for a user.
   * Teachers see conversations by courseId (assignmentId).
   * Parents see conversations by childId.
   * Filtering is done by participant lookup.
   */
  async getConversations(userId: string, userRole: string, query: { courseId?: string; childId?: string }) {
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
      include: { sender: { select: { firstName: true, lastName: true, avatarUrl: true } } },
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

  async createConversation(teacherId: string, parentId: string, subject?: string, teacherAssignmentId?: string) {
    return this.prisma.conversation.create({
      data: {
        subject,
        teacherAssignmentId,
        participants: {
          create: [{ teacherId }, { parentId }],
        },
      },
      include: { participants: true },
    });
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
