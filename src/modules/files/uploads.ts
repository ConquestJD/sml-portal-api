import { Injectable, PayloadTooLargeException, PipeTransform } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { checkedDocument } from './file-types';

const MB = 1024 * 1024;

/** Los archivos pasan por la memoria del servidor: este es el máximo de un envío completo. */
export const MAX_UPLOAD_MB = 60;

// Los navegadores envían el nombre en UTF-8; sin indicarlo, «Única.pdf» se guardaría como «Ãšnica.pdf».
export const uploadLimit = (megabytes: number) => ({
  limits: { fileSize: megabytes * MB },
  defParamCharset: 'utf8',
});
export const PHOTO_UPLOAD = uploadLimit(8);

/** Rechaza por tamaño antes de empezar a recibir los archivos. */
export function limitUploadSize(req: Request, _res: Response, next: NextFunction) {
  const isUpload = /^multipart\//i.test(req.headers['content-type'] ?? '');
  // Sin Content-Length no se sabe cuánto llegará; los navegadores siempre lo envían.
  if (isUpload && !(Number(req.headers['content-length']) <= MAX_UPLOAD_MB * MB)) {
    throw new PayloadTooLargeException(`El envío no puede superar ${MAX_UPLOAD_MB} MB en total.`);
  }
  next();
}

/** Comprueba los adjuntos antes de guardar nada, para no dejar una tarea o una entrega a medias. */
@Injectable()
export class DocumentsPipe implements PipeTransform {
  transform(files?: Express.Multer.File[]): Express.Multer.File[] {
    return (files ?? []).filter((f) => f.buffer?.length && f.originalname).map(checkedDocument);
  }
}
