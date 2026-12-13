import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
  ReviewPayoutMethodDto,
  SubmitPayoutMethodDto,
} from './payout-method.dto';
import { PayoutMethodsService } from './payout-methods.service';

type AuthenticatedRequest = Request & { user: AuthenticatedUser };

@Controller('payout-methods')
@UseGuards(JwtAuthGuard, RolesGuard)
export class PayoutMethodsController {
  constructor(private readonly service: PayoutMethodsService) {}

  @Get('me')
  @Roles(UserRole.BARBER)
  getMine(@Req() req: AuthenticatedRequest) {
    return this.service.getMine(req.user.userId);
  }

  @Put('me')
  @Roles(UserRole.BARBER)
  submit(@Req() req: AuthenticatedRequest, @Body() dto: SubmitPayoutMethodDto) {
    return this.service.submit(req.user.userId, dto);
  }

  @Get('reviews')
  @Roles(UserRole.ADMIN)
  list() {
    return this.service.listReviews();
  }

  @Patch('reviews/:id')
  @Roles(UserRole.ADMIN)
  review(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: ReviewPayoutMethodDto,
  ) {
    return this.service.review(req.user.userId, id, dto);
  }
}
