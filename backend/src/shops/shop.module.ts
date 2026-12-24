import { Module } from '@nestjs/common';

import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { VerificationModule } from '../verification/verification.module';
import { ShopController } from './shop.controller';
import { ShopService } from './shop.service';
import { SlotExpiryService } from './slot-expiry.service';
import { ApprovalExpiryService } from './approval-expiry.service';
import { AppointmentReminderService } from './appointment-reminder.service';

@Module({
  imports: [PrismaModule, NotificationsModule, VerificationModule],
  controllers: [ShopController],
  providers: [
    ShopService,
    SlotExpiryService,
    ApprovalExpiryService,
    AppointmentReminderService,
  ],
})
export class ShopModule {}
