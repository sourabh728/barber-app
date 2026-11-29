import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { AccountDeletionService } from './account-deletion.service';

@Global()
@Module({
  providers: [PrismaService, AccountDeletionService],
  exports: [PrismaService, AccountDeletionService],
})
export class PrismaModule {}
