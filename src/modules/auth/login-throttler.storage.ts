import type { ThrottlerStorage } from '@nestjs/throttler';
import type { RedisService } from './redis.service';

type Hit = { hits: number; msLeft: number };

const MAX_MEMORY_KEYS = 10_000;

/**
 * Cuenta los intentos en Redis, para que el límite sea el mismo en todas las copias de la API y no
 * se pierda al reiniciar. Si no hay Redis sigue contando en memoria: el límite nunca se apaga.
 */
export class LoginThrottlerStorage implements ThrottlerStorage {
  private readonly memory = new Map<
    string,
    { hits: number; expiresAt: number }
  >();

  constructor(private readonly redis: Pick<RedisService, 'getClient'>) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    _block: number,
    name: string,
  ) {
    const id = `throttle:${name}:${key}`;
    const { hits, msLeft } =
      (await this.hitRedis(id, ttl)) ?? this.hitMemory(id, ttl);
    const seconds = Math.ceil(msLeft / 1000);
    const isBlocked = hits > limit;
    return {
      totalHits: hits,
      timeToExpire: seconds,
      isBlocked,
      timeToBlockExpire: isBlocked ? seconds : 0,
    };
  }

  private async hitRedis(id: string, ttl: number): Promise<Hit | null> {
    const client = this.redis.getClient();
    if (client?.status !== 'ready') return null;
    try {
      // SET NX crea el contador con su caducidad una sola vez; INCR no la modifica.
      const replies = await client
        .multi()
        .set(id, 0, 'PX', ttl, 'NX')
        .incr(id)
        .pttl(id)
        .exec();
      const hits = Number(replies?.[1]?.[1]);
      const msLeft = Number(replies?.[2]?.[1]);
      return Number.isFinite(hits) && hits > 0
        ? { hits, msLeft: Math.max(msLeft, 0) }
        : null;
    } catch {
      return null;
    }
  }

  private hitMemory(id: string, ttl: number): Hit {
    const now = Date.now();
    if (this.memory.size > MAX_MEMORY_KEYS) {
      for (const [key, entry] of this.memory)
        if (entry.expiresAt <= now) this.memory.delete(key);
    }
    const current = this.memory.get(id);
    const entry =
      current && current.expiresAt > now
        ? current
        : { hits: 0, expiresAt: now + ttl };
    entry.hits += 1;
    this.memory.set(id, entry);
    return { hits: entry.hits, msLeft: entry.expiresAt - now };
  }
}
