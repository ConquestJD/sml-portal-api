import { firstValueFrom, of } from 'rxjs';
import { SignedFileUrlInterceptor } from './signed-file-url.interceptor';
import { detectImage } from './file-types';

// uuid se publica solo como ESM y Jest no lo carga.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

const run = (value: unknown) => {
  const r2: any = {
    trySignUrl: (key: string) => Promise.resolve(`firmada:${key}`),
  };
  return firstValueFrom(
    new SignedFileUrlInterceptor(r2).intercept({} as any, {
      handle: () => of(value),
    }),
  );
};

describe('SignedFileUrlInterceptor', () => {
  it('cambia la dirección permanente por una firmada, a cualquier profundidad', async () => {
    const createdAt = new Date();
    const file = {
      id: 'f',
      bucketKey: 'tasks/1.pdf',
      url: 'https://publico/tasks/1.pdf',
    };
    const result = await run({
      success: true,
      data: [{ id: 't', createdAt, attachments: [file] }],
    });
    expect(result).toEqual({
      success: true,
      data: [
        {
          id: 't',
          createdAt,
          attachments: [{ id: 'f', url: 'firmada:tasks/1.pdf' }],
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/bucketKey|publico/);
  });

  it('no toca lo que no es un archivo', async () => {
    const buffer = Buffer.from('x');
    expect(await run(buffer)).toBe(buffer);
    expect(await run(undefined)).toBeUndefined();
    expect(await run({ url: 'https://enlace', n: null })).toEqual({
      url: 'https://enlace',
      n: null,
    });
  });
});

describe('detectImage', () => {
  it('reconoce la imagen por su contenido', () => {
    expect(
      detectImage(Buffer.from('ffd8ffe000104a464946', 'hex'))?.mimeType,
    ).toBe('image/jpeg');
    expect(
      detectImage(Buffer.from('89504e470d0a1a0a00', 'hex'))?.mimeType,
    ).toBe('image/png');
    expect(detectImage(Buffer.from('RIFF1234WEBPVP8 '))?.mimeType).toBe(
      'image/webp',
    );
    expect(detectImage(Buffer.from('<script>alert(1)</script>'))).toBeNull();
    expect(detectImage(Buffer.alloc(0))).toBeNull();
  });
});
