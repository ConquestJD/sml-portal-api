import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class QueryConversationsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  courseId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  childId?: string;
}

export class SendMessageDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty({ message: 'Escribe un mensaje.' })
  @MaxLength(5000)
  content!: string;
}

/**
 * Quien llama siempre participa con su propia identidad: su `teacherId` o `parentId` sale de la
 * sesión, y el que envíe en el cuerpo se ignora.
 */
export class CreateConversationDto {
  @ApiPropertyOptional({ description: 'Obligatorio si quien inicia es el apoderado.' })
  @IsOptional()
  @IsString()
  teacherId?: string;

  @ApiPropertyOptional({ description: 'Obligatorio si quien inicia es el profesor.' })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  subject?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  teacherAssignmentId?: string;
}
