import {
  Controller,
  Get,
  Header,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { RouteTransfersService } from './route-transfers.service';

type AuthenticatedRequest = Request & { user: AuthenticatedUser };

@Controller('route-transfers')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class RouteTransfersController {
  constructor(private readonly service: RouteTransfersService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.service.list();
  }

  @Post('run')
  run(@Req() req: AuthenticatedRequest) {
    return this.service.run(true, req.user.userId);
  }

  @Post(':id/retry-unavailable')
  retryUnavailable(@Param('id') id: string, @Req() req: AuthenticatedRequest) {
    return this.service.retryUnavailable(id, req.user.userId);
  }
}
