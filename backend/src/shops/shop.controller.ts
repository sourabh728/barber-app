import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Delete,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Patch,
  Put,
  Post,
  Query,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Request } from 'express';
import { UserRole } from '../../generated/prisma/enums';

import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { createImageUploadOptions } from '../common/upload';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { CreateCustomerAppointmentDto } from './dto/create-customer-appointment.dto';
import { CreateShopDto } from './dto/create-shop.dto';
import { CreateShopStaffDto } from './dto/create-shop-staff.dto';
import { CreateShopServiceDto } from './dto/create-shop-service.dto';
import { DailyReportQueryDto } from './dto/daily-report.query.dto';
import { ListAppointmentsQueryDto } from './dto/list-appointments.query.dto';
import { ListShopsQueryDto } from './dto/list-shops.query.dto';
import { RespondSlotSuggestionDto } from './dto/respond-slot-suggestion.dto';
import { ShopAvailabilityQueryDto } from './dto/shop-availability.query.dto';
import { UpdateAppointmentDto } from './dto/update-appointment.dto';
import { UpdateShopDto } from './dto/update-shop.dto';
import { UpdateShopScheduleDto } from './dto/update-shop-schedule.dto';
import { UpdateShopServiceDto } from './dto/update-shop-service.dto';
import { UpdateShopStaffDto } from './dto/update-shop-staff.dto';
import { ShopService } from './shop.service';

type AuthenticatedRequest = Request & {
  user: AuthenticatedUser;
};

@Controller('shops')
export class ShopController {
  constructor(private readonly shopService: ShopService) {}

  /** Customer-facing shop catalog. Declared before :id / me routes. */
  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER, UserRole.BARBER, UserRole.ADMIN)
  listShops(
    @Query() query: ListShopsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.listShops(query, req.user.userId);
  }

  /** Shops the customer books repeatedly ("book again"). Before :id routes. */
  @Get('suggestions')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  listSuggestedShops(@Req() req: AuthenticatedRequest) {
    return this.shopService.listSuggestedShops(req.user.userId);
  }

  @Get('favorites')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  listFavoriteShops(@Req() req: AuthenticatedRequest) {
    return this.shopService.listFavoriteShops(req.user.userId);
  }

  @Put(':id/favorite')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  addFavoriteShop(
    @Param('id') shopId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.addFavoriteShop(req.user.userId, shopId);
  }

  @Delete(':id/favorite')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  removeFavoriteShop(
    @Param('id') shopId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.removeFavoriteShop(req.user.userId, shopId);
  }

  @Post()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER, UserRole.ADMIN)
  createShop(
    @Body() createShopDto: CreateShopDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.createShop(createShopDto, req.user.userId);
  }

  /** Owner's shop schedule. Declared before :id so "me" is not treated as an id. */
  @Get('me/schedule')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  getMySchedule(@Req() req: AuthenticatedRequest) {
    return this.shopService.getMySchedule(req.user.userId);
  }

  @Put('me/schedule')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  updateMySchedule(
    @Body() updateShopScheduleDto: UpdateShopScheduleDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.updateMySchedule(
      req.user.userId,
      updateShopScheduleDto,
    );
  }

  /** Owner's shop staff. Declared before :id so "me" is not treated as an id. */
  @Get('me/staff')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  listMyStaff(@Req() req: AuthenticatedRequest) {
    return this.shopService.listMyStaff(req.user.userId);
  }

  @Post('me/staff')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  createMyStaff(
    @Body() createShopStaffDto: CreateShopStaffDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.createMyStaff(req.user.userId, createShopStaffDto);
  }

  @Patch('me/staff/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  updateMyStaff(
    @Param('id') staffId: string,
    @Body() updateShopStaffDto: UpdateShopStaffDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.updateMyStaff(
      req.user.userId,
      staffId,
      updateShopStaffDto,
    );
  }

  @Delete('me/staff/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  deleteMyStaff(
    @Param('id') staffId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.deleteMyStaff(req.user.userId, staffId);
  }

  /** Owner's shop services catalog. Declared before :id. */
  @Get('me/services')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  listMyServices(@Req() req: AuthenticatedRequest) {
    return this.shopService.listMyServices(req.user.userId);
  }

  @Post('me/services')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  createMyService(
    @Body() createShopServiceDto: CreateShopServiceDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.createMyService(
      req.user.userId,
      createShopServiceDto,
    );
  }

  @Patch('me/services/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  updateMyService(
    @Param('id') serviceId: string,
    @Body() updateShopServiceDto: UpdateShopServiceDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.updateMyService(
      req.user.userId,
      serviceId,
      updateShopServiceDto,
    );
  }

  @Delete('me/services/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  deleteMyService(
    @Param('id') serviceId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.deleteMyService(req.user.userId, serviceId);
  }

  /** Owner's shop profile stats. Declared before :id so "me" is not treated as an id. */
  @Get('me/stats')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  getMyStats(@Req() req: AuthenticatedRequest) {
    return this.shopService.getMyStats(req.user.userId);
  }

  @Get('me/payment-history')
  @Header('Cache-Control', 'no-store')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  getMyPaymentHistory(
    @Req() req: AuthenticatedRequest,
    @Query('page', new DefaultValuePipe(0), ParseIntPipe) page: number,
  ) {
    return this.shopService.getMyPaymentHistory(req.user.userId, page);
  }

  @Get('me/setup-progress')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  getMySetupProgress(@Req() req: AuthenticatedRequest) {
    return this.shopService.getMySetupProgress(req.user.userId);
  }

  /** Owner's shop daily report. Declared before :id so "me" is not treated as an id. */
  @Get('me/reports/daily')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  getMyDailyReport(
    @Query() query: DailyReportQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.getMyDailyReport(req.user.userId, query.date);
  }

  /** Owner's shop appointments. Declared before :id so "me" is not treated as an id. */
  @Get('me/appointments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  listMyAppointments(
    @Query() query: ListAppointmentsQueryDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.listMyAppointments(
      req.user.userId,
      query.date,
      query.tab ?? 'upcoming',
    );
  }

  /** All open PENDING requests (any date) — used for call-style alerts. */
  @Get('me/appointments/pending')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  listMyPendingAppointments(@Req() req: AuthenticatedRequest) {
    return this.shopService.listMyPendingAppointments(req.user.userId);
  }

  @Post('me/appointments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  createMyAppointment(
    @Body() createAppointmentDto: CreateAppointmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.createMyAppointment(
      req.user.userId,
      createAppointmentDto,
    );
  }

  @Patch('me/appointments/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  updateMyAppointment(
    @Param('id') appointmentId: string,
    @Body() updateAppointmentDto: UpdateAppointmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.updateMyAppointment(
      req.user.userId,
      appointmentId,
      updateAppointmentDto,
    );
  }

  /** Owner's shop (one shop per barber). Declared before :id so "me" is not treated as an id. */
  @Patch('me')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  updateMyShop(
    @Body() updateShopDto: UpdateShopDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.updateMyShop(req.user.userId, updateShopDto);
  }

  @Post('me/photo')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER)
  @UseInterceptors(FileInterceptor('photo', createImageUploadOptions('shops')))
  uploadMyShopPhoto(
    @Req() req: AuthenticatedRequest,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) {
      throw new BadRequestException('Photo file is required');
    }
    return this.shopService.updateMyShopPhoto(req.user.userId, file.filename);
  }

  /** Occupied slots for a barber on a date (customer booking UI). */
  @Get(':id/availability')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER, UserRole.BARBER, UserRole.ADMIN)
  getShopAvailability(
    @Param('id') shopId: string,
    @Query() query: ShopAvailabilityQueryDto,
  ) {
    return this.shopService.getStaffOccupiedSlots(
      shopId,
      query.date,
      query.staffId,
    );
  }

  /** Customer-facing shop detail for booking. After all /me routes. */
  @Get(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER, UserRole.BARBER, UserRole.ADMIN)
  getShop(@Param('id') shopId: string, @Req() req: AuthenticatedRequest) {
    return this.shopService.getShopById(shopId, req.user.userId);
  }

  /** Customer books an appointment — always created as PENDING (awaiting approval). */
  @Post(':id/appointments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  createCustomerAppointment(
    @Param('id') shopId: string,
    @Body() dto: CreateCustomerAppointmentDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.createCustomerAppointment(
      shopId,
      req.user.userId,
      dto,
    );
  }

  /** Customer accepts or declines a slot suggested by the barber. */
  @Patch('customer-appointments/:id/slot-response')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.CUSTOMER)
  respondToSlotSuggestion(
    @Param('id') appointmentId: string,
    @Body() dto: RespondSlotSuggestionDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.respondToSlotSuggestion(
      req.user.userId,
      appointmentId,
      dto.accept,
    );
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.BARBER, UserRole.ADMIN)
  updateShop(
    @Param('id') shopId: string,
    @Body() updateShopDto: UpdateShopDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.shopService.updateShop(
      shopId,
      updateShopDto,
      req.user.userId,
      req.user.role,
    );
  }
}
