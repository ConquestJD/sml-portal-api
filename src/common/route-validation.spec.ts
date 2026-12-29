import { readdirSync } from 'fs';
import { join } from 'path';
import { getMetadataStorage } from 'class-validator';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';

// uuid se publica solo como ESM y Jest no lo carga.
jest.mock('uuid', () => ({ v4: () => 'uuid' }));

const root = join(__dirname, '../modules');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) =>
  f.endsWith('.controller.ts'),
);

const controllers = files.flatMap((file) =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Object.values(require(join(root, file)) as Record<string, any>).filter(
    (value) => typeof value === 'function' && value.name.endsWith('Controller'),
  ),
);

/**
 * `ValidationPipe` no comprueba nada si el tipo es `any`, `Partial<…>` o un objeto en línea: la ruta
 * acepta cualquier campo. Este test falla si alguna ruta nueva se queda sin su clase.
 */
it('todas las rutas validan su cuerpo y sus filtros con una clase', () => {
  expect(controllers.length).toBeGreaterThan(15);
  const open: string[] = [];
  for (const controller of controllers) {
    for (const method of Object.getOwnPropertyNames(controller.prototype)) {
      const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, method) ?? {};
      const types = Reflect.getMetadata('design:paramtypes', controller.prototype, method) ?? [];
      for (const [key, { index, data }] of Object.entries<any>(args)) {
        const kind = Number(key.split(':')[0]);
        if (data || ![RouteParamtypes.BODY, RouteParamtypes.QUERY].includes(kind)) continue;
        const rules = getMetadataStorage().getTargetValidationMetadatas(types[index], '', true, false);
        if (!rules.length) open.push(`${controller.name}.${method}`);
      }
    }
  }
  expect(open).toEqual([]);
});
