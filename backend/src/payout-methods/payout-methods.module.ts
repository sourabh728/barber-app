import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { PayoutMethodsController } from './payout-methods.controller';
import { PayoutMethodsService } from './payout-methods.service';

@Module({
  imports: [PrismaModule, NotificationsModule],
  controllers: [PayoutMethodsController],
  providers: [PayoutMethodsService],
})
export class PayoutMethodsModule {}
