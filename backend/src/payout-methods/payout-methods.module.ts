import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PayoutMethodsController } from './payout-methods.controller';
import { PayoutMethodsService } from './payout-methods.service';
import { RouteAccountsController } from './route-accounts.controller';
import { RouteAccountsService } from './route-accounts.service';
import { RouteTransfersController } from './route-transfers.controller';
import { RouteTransfersService } from './route-transfers.service';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [
    PayoutMethodsController,
    RouteAccountsController,
    RouteTransfersController,
  ],
  providers: [
    PayoutMethodsService,
    RouteAccountsService,
    RouteTransfersService,
  ],
})
export class PayoutMethodsModule {}
