import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';
import { normalizeEmail } from '../../../common/utils/username.util';

export class BootstrapDto {
  @ApiProperty({ example: 'Juan Diego' })
  @IsString()
  @MinLength(1)
  firstName!: string;

  @ApiProperty({ example: 'Huaman Monzon' })
  @IsString()
  @MinLength(1)
  lastName!: string;

  @ApiProperty({ example: 'admin@colegio.edu.pe' })
  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail()
  email!: string;

  @ApiProperty({ minLength: 8, description: 'Contraseña del primer administrador' })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;
}
