import { RedisService } from './redis.service';

const client = {
  status: 'connecting',
  on: jest.fn(),
  connect: jest.fn().mockRejectedValue(new Error('caído')),
  get: jest.fn().mockResolvedValue('valor'),
};
const options = jest.fn();
jest.mock('ioredis', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation((_url, opts) => {
    options(opts);
    return client;
  }),
}));

it('sigue intentando reconectar y vuelve a funcionar solo', async () => {
  const redis = new RedisService({ get: () => 'redis://redis.interno:6379' } as any);
  redis.onModuleInit();
  const { retryStrategy } = options.mock.calls[0][0];
  expect(retryStrategy(1)).toBeLessThan(retryStrategy(5));
  expect(retryStrategy(100_000)).toBe(10_000);

  expect(await redis.get('x')).toBeNull();
  client.status = 'ready';
  expect(await redis.get('x')).toBe('valor');
});
