import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MinLength } from 'class-validator';

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  currentPassword: string;

  @ApiProperty({ minLength: 8, description: 'No puede ser solo números (como el DNI inicial)' })
  @IsString()
  @MinLength(8, { message: 'La nueva contraseña debe tener al menos 8 caracteres.' })
  @Matches(/\D/, { message: 'La nueva contraseña no puede ser solo números. Añade alguna letra.' })
  newPassword: string;
}
