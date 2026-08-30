import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { RedisService } from './redis.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { FilesModule } from '../files/files.module';

@Module({
  imports: [
    ConfigModule,
    FilesModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.register({}),
  ],
  controllers: [AuthController],
  providers: [AuthService, RedisService, JwtStrategy],
  exports: [RedisService, JwtModule],
})
export class AuthModule {}
