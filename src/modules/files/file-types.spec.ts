import { checkedDocument, contentDisposition } from './file-types';
import { DocumentsPipe, limitUploadSize } from './uploads';

const upload = (originalname: string, content: Buffer | string, mimetype = 'text/html'): any => ({
  originalname,
  mimetype,
  buffer: Buffer.from(content as string),
});
const ZIP = Buffer.from('504b030414000600', 'hex');
const OLE = Buffer.from('d0cf11e0a1b11ae1', 'hex');
const JPG = Buffer.from('ffd8ffe000104a464946', 'hex');

describe('Archivos subidos', () => {
  it.each([
    ['tarea.pdf', '%PDF-1.7', 'application/pdf'],
    ['TAREA.DOCX', ZIP, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['notas.xls', OLE, 'application/vnd.ms-excel'],
    ['clase.mp4', Buffer.from('0000001866747970', 'hex'), 'video/mp4'],
    ['audio.mp3', Buffer.from('fffb9064', 'hex'), 'audio/mpeg'],
    ['nota de voz.opus', 'OggS....', 'audio/ogg'],
    ['apuntes.txt', 'Hola, ñandú', 'text/plain; charset=utf-8'],
  ])('admite %s y le pone su tipo, no el que declara el navegador', (name, content, type) => {
    expect(checkedDocument(upload(name, content))).toMatchObject({ originalname: name, mimetype: type });
  });

  it.each([
    ['pagina.html', '<script>1</script>'],
    ['dibujo.svg', '<svg onload="1"/>'],
    ['tarea.pdf', '<script>1</script>'],
    ['juego.exe', Buffer.from('4d5a9000', 'hex')],
    ['app.apk', ZIP],
    ['texto.txt', Buffer.from('4d5a9000', 'hex')],
    ['sin-extension', 'hola'],
  ])('rechaza %s', (name, content) => {
    expect(() => checkedDocument(upload(name, content, 'application/pdf'))).toThrow('No se admite el archivo');
  });

  it('corrige la extensión cuando el contenido solo puede ser una cosa', () => {
    expect(checkedDocument(upload('foto.png', JPG))).toMatchObject({ originalname: 'foto.jpg', mimetype: 'image/jpeg' });
    expect(checkedDocument(upload('foto', JPG))).toMatchObject({ originalname: 'foto.jpg', ext: 'jpg' });
  });

  it('solo abre en el navegador lo que no ejecuta nada', () => {
    expect(contentDisposition('application/pdf', 'Única (1).pdf')).toBe(
      "inline; filename*=UTF-8''%C3%9Anica%20%281%29.pdf",
    );
    expect(contentDisposition('text/plain; charset=utf-8', 'a.txt')).toMatch(/^attachment;/);
    expect(contentDisposition('application/zip', 'a"\r\nX: 1.zip')).not.toMatch(/["\r\n]/);
  });

  it('descarta los vacíos y rechaza el envío entero si uno no vale', () => {
    const pipe = new DocumentsPipe();
    expect(pipe.transform(undefined)).toEqual([]);
    expect(pipe.transform([upload('a.pdf', ''), upload('b.pdf', '%PDF-1')])).toHaveLength(1);
    expect(() => pipe.transform([upload('b.pdf', '%PDF-1'), upload('c.html', '<p>')])).toThrow();
  });

  it('rechaza por tamaño antes de recibir el envío', () => {
    const send = (length?: string, type = 'multipart/form-data; boundary=x') => () => {
      const next = jest.fn();
      limitUploadSize({ headers: { 'content-type': type, 'content-length': length } } as any, {} as any, next);
      expect(next).toHaveBeenCalled();
    };
    expect(send(String(5 * 1024 * 1024))).not.toThrow();
    expect(send(String(61 * 1024 * 1024))).toThrow('60 MB');
    expect(send(undefined)).toThrow('60 MB');
    expect(send(undefined, 'application/json')).not.toThrow();
  });
});
