import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

/** El hash de la contraseña nunca sale en una consulta salvo que se pida con `omit: { passwordHash: false }`. */
const HIDDEN_FIELDS = { user: { passwordHash: true } } as const;

@Injectable()
export class PrismaService
  extends PrismaClient<Prisma.PrismaClientOptions & { omit: typeof HIDDEN_FIELDS }>
  implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private pool: Pool;

  constructor(private config: ConfigService) {
    const connectionString = config.get<string>('DATABASE_URL');

    const pool = new Pool({ connectionString });
    const adapter = new PrismaPg(pool);

    super({
      adapter,
      omit: HIDDEN_FIELDS,
      log: [
        { emit: 'stdout', level: 'error' },
        { emit: 'stdout', level: 'warn' },
      ],
    });

    // Keep reference to close it on destroy
    // We store it after super() because TS requires super() first
    (this as any)._pgPool = pool;
  }

  async onModuleInit() {
    await this.$connect();
    this.logger.log('Prisma connected to PostgreSQL');
  }

  async onModuleDestroy() {
    await this.$disconnect();
    await (this as any)._pgPool?.end();
  }
}
