import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  private client: Redis | null = null;
  private down = false;

  constructor(private config: ConfigService) {}

  onModuleInit() {
    const url = (this.config.get<string>('REDIS_URL') ?? '').trim();
    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    const looksLocal = !url || /localhost|127\.0\.0\.1/i.test(url);

    if (isProd && looksLocal) {
      this.logger.warn(
        'REDIS_URL no apunta a un Redis remoto. Login y dashboards siguen; refresh y caché quedan desactivados.',
      );
      return;
    }

    this.client = new Redis(url || 'redis://localhost:6379', {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      enableOfflineQueue: false,
      // Reintenta siempre: si se rindiera, una caída breve dejaría sin renovar sesiones hasta reiniciar.
      retryStrategy: (times) => Math.min(times * 200, 10_000),
    });

    this.client.on('ready', () => {
      this.down = false;
      this.logger.log('Redis connected');
    });
    // Salta en cada reintento: se registra solo el primero de cada caída.
    this.client.on('error', (err) => {
      if (!this.down) this.logger.warn(`Redis no disponible: ${err.message}. Se sigue sin él y se reintenta.`);
      this.down = true;
    });

    // El fallo ya lo registra el evento 'error'.
    void this.client.connect().catch(() => undefined);
  }

  async onModuleDestroy() {
    if (!this.client) return;
    try {
      await this.client.quit();
    } catch {
      this.client.disconnect();
    }
  }

  async get(key: string): Promise<string | null> {
    if (!this.ready()) return null;
    try {
      return await this.client!.get(key);
    } catch (err) {
      this.logger.warn(`Redis GET falló: ${(err as Error).message}`);
      return null;
    }
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (!this.ready()) return;
    try {
      if (ttlSeconds) {
        await this.client!.set(key, value, 'EX', ttlSeconds);
      } else {
        await this.client!.set(key, value);
      }
    } catch (err) {
      this.logger.warn(`Redis SET falló: ${(err as Error).message}`);
    }
  }

  async del(key: string): Promise<void> {
    if (!this.ready()) return;
    try {
      await this.client!.del(key);
    } catch (err) {
      this.logger.warn(`Redis DEL falló: ${(err as Error).message}`);
    }
  }

  async setJson<T>(key: string, value: T, ttlSeconds?: number): Promise<void> {
    await this.set(key, JSON.stringify(value), ttlSeconds);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  }

  getClient(): Redis | null {
    return this.client;
  }

  private ready(): boolean {
    return this.client?.status === 'ready';
  }
}
