import { LoginThrottlerStorage } from './login-throttler.storage';

const hit = (storage: LoginThrottlerStorage, key = 'k', ttl = 60_000) =>
  storage.increment(key, ttl, 2, ttl, 'cuenta');

describe('LoginThrottlerStorage', () => {
  afterEach(() => jest.useRealTimers());

  it('sin Redis cuenta en memoria y se libera al pasar la ventana', async () => {
    jest.useFakeTimers();
    const storage = new LoginThrottlerStorage({ getClient: () => null });
    await hit(storage);
    expect((await hit(storage)).isBlocked).toBe(false);
    expect(await hit(storage)).toMatchObject({
      totalHits: 3,
      isBlocked: true,
      timeToBlockExpire: 60,
    });
    expect((await hit(storage, 'otra')).isBlocked).toBe(false);
    jest.advanceTimersByTime(60_001);
    expect((await hit(storage)).totalHits).toBe(1);
  });

  it('usa el contador de Redis y vuelve a la memoria si falla', async () => {
    let hits = 5;
    const chain: any = {
      set: () => chain,
      incr: () => chain,
      pttl: () => chain,
      exec: () =>
        Promise.resolve([
          [null, null],
          [null, ++hits],
          [null, 30_000],
        ]),
    };
    const client: any = { status: 'ready', multi: () => chain };
    const storage = new LoginThrottlerStorage({ getClient: () => client });
    expect(await hit(storage)).toMatchObject({
      totalHits: 6,
      isBlocked: true,
      timeToExpire: 30,
    });

    chain.exec = () => Promise.reject(new Error('caído'));
    expect((await hit(storage)).totalHits).toBe(1);
  });
});
