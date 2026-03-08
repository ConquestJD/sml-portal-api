import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from './r2.service';

@Injectable()
export class FilesService {
  constructor(
    private prisma: PrismaService,
    private r2: R2Service,
  ) {}

  async uploadFile(
    file: Express.Multer.File,
    folder: string,
    ownerId: string,
    ownerType: string,
    refId?: string,
  ) {
    const result = await this.r2.upload(file, folder);

    const fileData: any = {
      ownerId,
      ownerType,
      bucketKey: result.bucketKey,
      filename: result.filename,
      mimeType: result.mimeType,
      size: result.size,
      url: result.url,
    };

    // Associate with the parent entity
    if (ownerType === 'task' && refId) fileData.taskId = refId;
    else if (ownerType === 'submission' && refId) fileData.submissionId = refId;
    else if (ownerType === 'announcement' && refId) fileData.announcementId = refId;
    else if (ownerType === 'material' && refId) fileData.materialId = refId;
    else if (ownerType === 'message' && refId) fileData.messageId = refId;
    else if (ownerType === 'student_doc' && refId) fileData.studentDocId = refId;
    else if (ownerType === 'justification' && refId) fileData.justificationId = refId;

    return this.prisma.fileObject.create({ data: fileData });
  }

  async uploadMany(
    files: Express.Multer.File[],
    folder: string,
    ownerId: string,
    ownerType: string,
    refId?: string,
  ) {
    return Promise.all(
      files.map((f) => this.uploadFile(f, folder, ownerId, ownerType, refId)),
    );
  }

  async getPresignedUrl(fileId: string, requestingUserId: string): Promise<string> {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException('File not found');

    // Ownership check — callers can pass their ID to validate
    // More granular checks are done in each domain service
    return this.r2.getPresignedUrl(file.bucketKey);
  }

  async delete(fileId: string, requestingUserId: string) {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException('File not found');
    if (file.ownerId !== requestingUserId) throw new ForbiddenException('Not allowed');

    await this.r2.delete(file.bucketKey);
    await this.prisma.fileObject.delete({ where: { id: fileId } });
    return { message: 'File deleted' };
  }

  async findByRef(ownerType: string, refId: string) {
    return this.prisma.fileObject.findMany({
      where: { ownerType, OR: this.buildOwnerFilter(ownerType, refId) },
      orderBy: { createdAt: 'asc' },
    });
  }

  private buildOwnerFilter(ownerType: string, refId: string) {
    const map: Record<string, any> = {
      task: [{ taskId: refId }],
      submission: [{ submissionId: refId }],
      announcement: [{ announcementId: refId }],
      material: [{ materialId: refId }],
      message: [{ messageId: refId }],
      student_doc: [{ studentDocId: refId }],
      justification: [{ justificationId: refId }],
    };
    return map[ownerType] || [];
  }
}
