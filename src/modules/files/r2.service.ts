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
import { checkedDocument, contentDisposition, detectImage } from './file-types';

export interface UploadResult {
  bucketKey: string;
  filename: string;
  mimeType: string;
  size: number;
}

@Injectable()
export class R2Service {
  private readonly logger = new Logger(R2Service.name);
  private readonly s3: S3Client;
  /** Documentos: tareas, entregas, justificaciones, expedientes. Debe ser privado. */
  private readonly bucket: string;
  /** Solo fotos de perfil. Es el único que se sirve con R2_PUBLIC_URL. */
  private readonly publicBucket: string;
  private readonly publicUrl: string;
  /** S3 API URL listo para usar (R2 / MinIO). Si falta o es inválido, no se suben archivos. */
  private readonly objectStorageEndpoint?: string;

  constructor(private config: ConfigService) {
    this.bucket = config.get<string>('R2_BUCKET', 'portal-sml');
    this.publicBucket = config.get<string>('R2_PUBLIC_BUCKET')?.trim() || this.bucket;
    this.publicUrl = (config.get<string>('R2_PUBLIC_URL') ?? '').replace(/\/+$/, '');
    if (this.publicUrl && this.publicBucket === this.bucket) {
      this.logger.warn(
        'Las fotos y los documentos comparten bucket y R2_PUBLIC_URL lo hace público. Define R2_PUBLIC_BUCKET con otro bucket para las fotos y quita el acceso público a R2_BUCKET.',
      );
    }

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

  /** Guarda un documento privado. Para leerlo hace falta un enlace firmado. */
  async upload(file: Express.Multer.File, folder: string): Promise<UploadResult> {
    const checked = checkedDocument(file);
    return this.put(this.bucket, checked, folder, checked.ext);
  }

  /** Guarda una foto de perfil y devuelve su dirección pública. Solo admite imágenes de verdad. */
  async uploadPublic(
    file: Express.Multer.File | undefined,
    folder: string,
  ): Promise<{ url: string }> {
    const image = file?.buffer && detectImage(file.buffer);
    if (!image) throw new BadRequestException('Usa una imagen JPG, PNG o WebP.');
    const { bucketKey } = await this.put(
      this.publicBucket,
      { ...file, originalname: `foto.${image.ext}`, mimetype: image.mimeType },
      folder,
      image.ext,
    );
    return { url: this.publicUrl ? `${this.publicUrl}/${bucketKey}` : '' };
  }

  private async put(
    bucket: string,
    file: Express.Multer.File,
    folder: string,
    ext: string,
  ): Promise<UploadResult> {
    if (!this.objectStorageEndpoint) {
      throw new BadRequestException(
        'Almacenamiento de archivos no configurado: define R2_ENDPOINT (URL del API S3 de R2) y credenciales en .env, o crea la tarea sin archivos adjuntos.',
      );
    }

    const key = `${folder}/${uuidv4()}.${ext}`;

    await this.s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
        ContentDisposition: contentDisposition(file.mimetype, file.originalname),
        ContentLength: file.size,
      }),
    );

    this.logger.log(`Uploaded file to R2: ${key}`);

    return {
      bucketKey: key,
      filename: file.originalname,
      mimeType: file.mimetype,
      size: file.size,
    };
  }

  async delete(key: string): Promise<void> {
    await this.remove(this.bucket, key);
  }

  private async remove(bucket: string, key: string): Promise<void> {
    if (!this.objectStorageEndpoint) {
      throw new BadRequestException(
        'Almacenamiento de archivos no configurado (R2_ENDPOINT).',
      );
    }
    await this.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    this.logger.log(`Deleted file from R2: ${key}`);
  }

  /** Enlace firmado para incluirlo en una respuesta. `null` si el almacenamiento no está configurado. */
  async trySignUrl(key: string): Promise<string | null> {
    return this.objectStorageEndpoint ? this.getPresignedUrl(key) : null;
  }

  /** Borra varios documentos y, si se indica, la foto de perfil. Devuelve las claves que no se pudieron borrar. */
  async deleteMany(keys: string[], photoUrl?: string | null): Promise<string[]> {
    const targets = keys.map((key) => ({ bucket: this.bucket, key }));
    if (photoUrl && this.publicUrl && photoUrl.startsWith(`${this.publicUrl}/`)) {
      targets.push({ bucket: this.publicBucket, key: photoUrl.slice(this.publicUrl.length + 1) });
    }
    const results = await Promise.allSettled(targets.map((t) => this.remove(t.bucket, t.key)));
    const failed = targets.filter((_, i) => results[i].status === 'rejected').map((t) => t.key);
    if (failed.length) this.logger.error(`Archivos sin borrar: ${failed.join(', ')}`);
    return failed;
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
