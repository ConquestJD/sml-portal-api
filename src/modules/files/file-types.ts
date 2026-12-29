import { BadRequestException } from '@nestjs/common';

type FileType = { ext: string; mimeType: string };

type Format = {
  matches: (data: Buffer) => boolean;
  /** Extensiones posibles para ese contenido y el tipo con el que se guarda cada una. */
  types: Record<string, string>;
};

const starts = (...hex: string[]) => (data: Buffer) =>
  hex.some((h) => data.subarray(0, h.length / 2).toString('hex') === h);
const textAt = (data: Buffer, from: number, value: string) =>
  data.toString('latin1', from, from + value.length) === value;

const DOC = 'application/msword';
const XLS = 'application/vnd.ms-excel';
const PPT = 'application/vnd.ms-powerpoint';
const OOXML = 'application/vnd.openxmlformats-officedocument';
const DOCX = `${OOXML}.wordprocessingml.document`;
const XLSX = `${OOXML}.spreadsheetml.sheet`;
const PPTX = `${OOXML}.presentationml.presentation`;
const ODF = 'application/vnd.oasis.opendocument';

const JPG: Format = { matches: starts('ffd8ff'), types: { jpg: 'image/jpeg', jpeg: 'image/jpeg' } };
const PNG: Format = { matches: starts('89504e470d0a1a0a'), types: { png: 'image/png' } };
const WEBP: Format = {
  matches: (d) => textAt(d, 0, 'RIFF') && textAt(d, 8, 'WEBP'),
  types: { webp: 'image/webp' },
};

const DOCUMENT_FORMATS: Format[] = [
  JPG,
  PNG,
  WEBP,
  { matches: starts('47494638'), types: { gif: 'image/gif' } },
  { matches: (d) => d.subarray(0, 1024).includes('%PDF-'), types: { pdf: 'application/pdf' } },
  // Office antiguo, y también el moderno cuando está protegido con contraseña.
  {
    matches: starts('d0cf11e0a1b11ae1'),
    types: { doc: DOC, xls: XLS, ppt: PPT, docx: DOCX, xlsx: XLSX, pptx: PPTX },
  },
  { matches: (d) => textAt(d, 0, '{\\rtf'), types: { rtf: 'application/rtf', doc: DOC } },
  {
    matches: starts('504b0304', '504b0506'),
    types: {
      docx: DOCX,
      xlsx: XLSX,
      pptx: PPTX,
      odt: `${ODF}.text`,
      ods: `${ODF}.spreadsheet`,
      odp: `${ODF}.presentation`,
      zip: 'application/zip',
    },
  },
  { matches: starts('526172211a07'), types: { rar: 'application/vnd.rar' } },
  {
    matches: (d) => textAt(d, 4, 'ftyp'),
    types: {
      mp4: 'video/mp4',
      m4v: 'video/mp4',
      mov: 'video/quicktime',
      m4a: 'audio/mp4',
      heic: 'image/heic',
      heif: 'image/heif',
    },
  },
  { matches: starts('1a45dfa3'), types: { webm: 'video/webm' } },
  { matches: (d) => textAt(d, 0, 'RIFF') && textAt(d, 8, 'WAVE'), types: { wav: 'audio/wav' } },
  // Notas de voz de WhatsApp.
  { matches: (d) => textAt(d, 0, 'OggS'), types: { ogg: 'audio/ogg', opus: 'audio/ogg' } },
  {
    matches: (d) => textAt(d, 0, 'ID3') || (d[0] === 0xff && (d[1] & 0xe6) === 0xe2),
    types: { mp3: 'audio/mpeg' },
  },
  {
    matches: (d) => !d.subarray(0, 8192).includes(0),
    types: { txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8' },
  },
];

/** Se pueden abrir en el navegador sin riesgo. El resto se descarga. */
const OPENS_IN_BROWSER = /^(image|video|audio)\/|^application\/pdf$/;

const extensionOf = (filename: string) => /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1].toLowerCase() ?? '';

function identify(data: Buffer, filename: string, formats: Format[]): FileType | null {
  const ext = extensionOf(filename);
  for (const { matches, types } of formats) {
    if (!matches(data)) continue;
    if (types[ext]) return { ext, mimeType: types[ext] };
    // Una foto JPG llamada .png se corrige sola. Un ZIP llamado .apk es otra cosa: no pasa.
    const options = [...new Set(Object.values(types))];
    if (options.length === 1 && !types.txt) return { ext: Object.keys(types)[0], mimeType: options[0] };
  }
  return null;
}

/** Foto de perfil: JPG, PNG o WebP según su contenido. El nombre y el tipo que envía el navegador se pueden falsear. */
export function detectImage(data: Buffer): FileType | null {
  return identify(data, '', [JPG, PNG, WEBP]);
}

/**
 * Comprueba un documento por su contenido y le pone el tipo y la extensión que elige el servidor.
 * Lanza 400 si no es de los admitidos.
 */
export function checkedDocument(file: Express.Multer.File): Express.Multer.File & { ext: string } {
  const type = identify(file.buffer, file.originalname, DOCUMENT_FORMATS);
  if (!type) {
    throw new BadRequestException(
      `No se admite el archivo «${file.originalname}». Usa PDF, Word, Excel, PowerPoint, texto, imagen, audio, video o ZIP.`,
    );
  }
  const originalname =
    extensionOf(file.originalname) === type.ext
      ? file.originalname
      : `${file.originalname.replace(/\.[^.]*$/, '')}.${type.ext}`;
  return { ...file, originalname, mimetype: type.mimeType, ext: type.ext };
}

/** Cabecera con la que el almacenamiento entrega el archivo. */
export function contentDisposition(mimeType: string, filename: string): string {
  const mode = OPENS_IN_BROWSER.test(mimeType) ? 'inline' : 'attachment';
  const name = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  return `${mode}; filename*=UTF-8''${name}`;
}
