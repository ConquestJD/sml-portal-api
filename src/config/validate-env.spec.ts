import { validateEnv } from './validate-env';

const ok = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/sml',
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
};

describe('validateEnv', () => {
  it('no arranca si falta un secreto o la base', () => {
    expect(validateEnv(ok)).toBe(ok);
    for (const key of Object.keys(ok)) {
      expect(() => validateEnv({ ...ok, [key]: ' ' })).toThrow(key);
    }
  });

  it('en producción no acepta los secretos de .env.example', () => {
    const example = { ...ok, JWT_ACCESS_SECRET: 'change_me_access' };
    expect(() => validateEnv(example)).not.toThrow();
    expect(() => validateEnv({ ...example, NODE_ENV: 'production' })).toThrow(
      'JWT_ACCESS_SECRET',
    );
  });
});
