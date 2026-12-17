import {
  Controller,
  Body,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Request } from 'express';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { ListCustomerAppointmentsQueryDto } from './dto/list-customer-appointments.query.dto';
import { CustomerService } from './customer.service';
import { CancelAppointmentDto } from './dto/cancel-appointment.dto';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

/**
 * Self-service booking history. Scoped to the signed-in user rather than a
 * role, mirroring `GET /auth/me`, so it stays correct for any account that
 * books an appointment.
 */
@Controller('customers')
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  @Get('me/appointments')
  @UseGuards(JwtAuthGuard)
  listMyAppointments(
    @Query() query: ListCustomerAppointmentsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.customerService.listMyAppointments(
      req.user.userId,
      query.status,
    );
  }

  @Get('me/stats')
  @UseGuards(JwtAuthGuard)
  getMyStats(@Req() req: AuthenticatedRequest) {
    return this.customerService.getMyStats(req.user.userId);
  }

  @Get('me/appointments/:id')
  @UseGuards(JwtAuthGuard)
  getMyAppointment(
    @Param('id') appointmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.customerService.getMyAppointment(
      req.user.userId,
      appointmentId,
    );
  }

  @Get('me/appointments/:id/cancellation-quote')
  @UseGuards(JwtAuthGuard)
  cancellationQuote(
    @Param('id') appointmentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.customerService.getCancellationQuote(
      req.user.userId,
      appointmentId,
    );
  }

  @Patch('me/appointments/:id/cancel')
  @UseGuards(JwtAuthGuard)
  cancelMyAppointment(
    @Param('id') appointmentId: string,
    @Req() req: AuthenticatedRequest,
    @Body() dto: CancelAppointmentDto,
  ) {
    return this.customerService.cancelMyAppointment(
      req.user.userId,
      appointmentId,
      dto,
    );
  }
}
