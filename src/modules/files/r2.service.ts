import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { v4 as uuidv4 } from 'uuid';

export interface UploadResult {
  bucketKey: string;
  url: string;
  filename: string;
  mimeType: string;
  size: number;
}

@Injectable()
export class R2Service {
  private readonly logger = new Logger(R2Service.name);
  private readonly s3: S3Client;
  private readonly bucket: string;
  private readonly publicUrl: string;
  /** S3 API URL listo para usar (R2 / MinIO). Si falta o es inválido, no se suben archivos. */
  private readonly objectStorageEndpoint?: string;

  constructor(private config: ConfigService) {
    this.bucket = config.get<string>('R2_BUCKET', 'portal-sml');
    this.publicUrl = (config.get<string>('R2_PUBLIC_URL') ?? '').replace(/\/+$/, '');

    const raw = config.get<string | undefined>('R2_ENDPOINT');
    const trimmed =
      raw !== undefined && raw !== null && String(raw).trim() !== ''
        ? String(raw).trim()
        : undefined;

    let endpoint: string | undefined;
    if (trimmed) {
      try {
        const u = new URL(trimmed);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          throw new TypeError('R2_ENDPOINT must use http or https');
        }
        endpoint = trimmed;
      } catch {
        this.logger.error(
          `R2_ENDPOINT no es una URL absoluta válida (ej. https://<account>.r2.cloudflarestorage.com). Valor recibido: "${raw}"`,
        );
      }
    } else {
      this.logger.warn(
        'R2_ENDPOINT está vacío: las subidas a objeto (R2) están deshabilitadas. Rellena R2_ENDPOINT en .env para adjuntos.',
      );
    }

    this.objectStorageEndpoint = endpoint;

    const forcePathStyle =
      this.config.get<string>('R2_FORCE_PATH_STYLE', 'true') !== 'false';

    this.s3 = new S3Client({
      region: 'auto',
      ...(endpoint ? { endpoint, forcePathStyle } : {}),
      credentials: {
        accessKeyId: config.get<string>('R2_ACCESS_KEY_ID', ''),
        secretAccessKey: config.get<string>('R2_SECRET_ACCESS_KEY', ''),
      },
    });
  }

  async upload(
    file: Express.Multer.File,
    folder: string,
  ): Promise<UploadResult> {
    if (!this.objectStorageEndpoint) {
      throw new BadRequestException(
        'Almacenamiento de archivos no configurado: define R2_ENDPOINT (URL del API S3 de R2) y credenciales en .env, o crea la tarea sin archivos adjuntos.',
      );
    }

    const ext = file.originalname.split('.').pop();
    const key = `${folder}/${uuidv4()}.${ext}`;

    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
        ContentLength: file.size,
      }),
    );

    this.logger.log(`Uploaded file to R2: ${key}`);

    const url = this.publicUrl ? `${this.publicUrl}/${key}` : '';

    return {
      bucketKey: key,
      url,
      filename: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
    };
  }

  async delete(key: string): Promise<void> {
    if (!this.objectStorageEndpoint) {
      throw new BadRequestException(
        'Almacenamiento de archivos no configurado (R2_ENDPOINT).',
      );
    }
    await this.s3.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    this.logger.log(`Deleted file from R2: ${key}`);
  }

  async getPresignedUrl(key: string, expiresIn = 3600): Promise<string> {
    if (!this.objectStorageEndpoint) {
      throw new BadRequestException(
        'Almacenamiento de archivos no configurado (R2_ENDPOINT).',
      );
    }
    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key });
    return getSignedUrl(this.s3, command, { expiresIn });
  }
}
