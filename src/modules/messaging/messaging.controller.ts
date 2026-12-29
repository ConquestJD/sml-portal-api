import { Body, Controller, Get, Param, Patch, Post, Query, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { MessagingService } from './messaging.service';
import { CreateConversationDto, QueryConversationsDto, SendMessageDto } from './dto/messaging.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';

@ApiTags('Messaging')
@ApiBearerAuth('access-token')
@Roles(Role.TEACHER, Role.PARENT)
@Controller('messaging')
export class MessagingController {
  constructor(private readonly messagingService: MessagingService) {}

  @Get('conversations')
  @ApiOperation({ summary: 'Listar mis conversaciones (filtro por courseId o childId)' })
  getConversations(@CurrentUser() user: JwtPayload, @Query() query: QueryConversationsDto) {
    return this.messagingService.getConversations(user.sub, user.role, query);
  }

  @Get('conversations/:id')
  @ApiOperation({ summary: 'Obtener conversación con mensajes' })
  getConversation(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.messagingService.getConversation(id, user.sub, user.role);
  }

  @Post('conversations/:id/messages')
  @ApiOperation({ summary: 'Enviar mensaje en conversación' })
  sendMessage(@Param('id') id: string, @CurrentUser() user: JwtPayload, @Body() body: SendMessageDto) {
    return this.messagingService.sendMessage(id, user.sub, user.role, body.content);
  }

  @Patch('conversations/:id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Marcar conversación como leída' })
  markRead(@Param('id') id: string, @CurrentUser() user: JwtPayload) {
    return this.messagingService.markRead(id, user.sub, user.role);
  }

  @Post('conversations')
  @ApiOperation({ summary: 'Crear nueva conversación' })
  createConversation(@CurrentUser() user: JwtPayload, @Body() body: CreateConversationDto) {
    return this.messagingService.createConversation(user.sub, user.role, body);
  }
}
