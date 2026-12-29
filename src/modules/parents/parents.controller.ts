import { Body, Controller, Get, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ParentsService } from './parents.service';
import { CreateParentDto, QueryParentsDto, UpdateParentDto } from './dto/create-parent.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/constants/roles.constant';

@ApiTags('Parents')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('parents')
export class ParentsController {
  constructor(private readonly parentsService: ParentsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar padres/tutores' })
  findAll(@Query() query: QueryParentsDto) {
    return this.parentsService.findAll(query);
  }

  @Post()
  @ApiOperation({ summary: 'Crear padre/tutor (crea usuario + perfil)' })
  create(@Body() dto: CreateParentDto) {
    return this.parentsService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener padre/tutor por ID' })
  findOne(@Param('id') id: string) {
    return this.parentsService.findOne(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar datos del padre/tutor' })
  update(@Param('id') id: string, @Body() dto: UpdateParentDto) {
    return this.parentsService.update(id, dto);
  }

  @Get(':id/children')
  @ApiOperation({ summary: 'Hijos vinculados al padre' })
  getChildren(@Param('id') id: string) {
    return this.parentsService.getChildren(id);
  }

  @Get(':id/payments')
  @ApiOperation({ summary: 'Pagos del padre' })
  getPayments(@Param('id') id: string) {
    return this.parentsService.getPayments(id);
  }
}
