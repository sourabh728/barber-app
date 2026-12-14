import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import {
  MatchRouteAccountDto,
  RejectRouteAccountDto,
  RouteAccountRevisionDto,
  SubmitRouteAccountDto,
} from './route-account.dto';
import { RouteAccountsService } from './route-accounts.service';

type AuthenticatedRequest = Request & { user: AuthenticatedUser };

@Controller('route-accounts')
@UseGuards(JwtAuthGuard, RolesGuard)
export class RouteAccountsController {
  constructor(private readonly service: RouteAccountsService) {}

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @Roles(UserRole.BARBER, UserRole.ADMIN)
  mine(@Req() req: AuthenticatedRequest) {
    return this.service.mine(req.user.userId);
  }

  @Put('me')
  @Roles(UserRole.BARBER, UserRole.ADMIN)
  submit(@Req() req: AuthenticatedRequest, @Body() dto: SubmitRouteAccountDto) {
    return this.service.submit(req.user.userId, dto);
  }

  @Get('reviews')
  @Header('Cache-Control', 'no-store')
  @Roles(UserRole.ADMIN)
  list() {
    return this.service.list();
  }

  @Post(':id/create')
  @Roles(UserRole.ADMIN)
  create(@Param('id') id: string, @Body() dto: RouteAccountRevisionDto) {
    return this.service.create(id, dto.revision);
  }

  @Post(':id/reject')
  @Roles(UserRole.ADMIN)
  reject(@Param('id') id: string, @Body() dto: RejectRouteAccountDto) {
    return this.service.reject(id, dto.revision, dto.reason);
  }

  @Post(':id/confirm-name')
  @Roles(UserRole.ADMIN)
  confirmName(
    @Param('id') id: string,
    @Body() dto: MatchRouteAccountDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.service.confirmName(id, dto.revision, req.user.userId);
  }

  @Post(':id/refresh')
  @Roles(UserRole.ADMIN)
  refresh(@Param('id') id: string, @Body() dto: RouteAccountRevisionDto) {
    return this.service.refresh(id, dto.revision);
  }
}
