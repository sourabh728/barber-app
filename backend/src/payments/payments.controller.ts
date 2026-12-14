import {
  Controller,
  Body,
  Get,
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
import { VerifyAppointmentPaymentDto } from './dto/verify-appointment-payment.dto';
import { PaymentsService } from './payments.service';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('customers/me/appointments/:appointmentId/payment')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get('quote')
  getQuote(
    @Param('appointmentId') appointmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.getAppointmentPaymentQuote(
      req.user.userId,
      appointmentId,
    );
  }

  @Post('order')
  createOrder(
    @Param('appointmentId') appointmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.createAppointmentOrder(
      req.user.userId,
      appointmentId,
    );
  }

  @Post('verify')
  verifyPayment(
    @Param('appointmentId') appointmentId: string,
    @Body() dto: VerifyAppointmentPaymentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.verifyAppointmentPayment(
      req.user.userId,
      appointmentId,
      dto,
    );
  }

  @Get('status')
  refreshPayment(
    @Param('appointmentId') appointmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.paymentsService.refreshAppointmentPayment(
      req.user.userId,
      appointmentId,
    );
  }
}
