import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums';
import { tryDeleteUpload } from '../common/upload';
import { PrismaService } from './prisma.service';

@Injectable()
export class AccountDeletionService {
  constructor(private readonly prisma: PrismaService) {}

  async deleteAccount(userId: string) {
    const photos = await this.prisma.$transaction(
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            email: true,
            role: true,
            photoUrl: true,
            shops: { select: { id: true, photoUrl: true } },
          },
        });
        if (!user) throw new NotFoundException('Account not found.');
        if (user.role !== UserRole.CUSTOMER && user.role !== UserRole.BARBER) {
          throw new ForbiddenException(
            'Administrator accounts cannot be deleted.',
          );
        }

        const shopIds = user.shops.map((shop) => shop.id);
        const appointments = await tx.appointment.findMany({
          where: { OR: [{ customerId: userId }, { shopId: { in: shopIds } }] },
          select: { id: true },
        });
        const appointmentIds = appointments.map(
          (appointment) => appointment.id,
        );
        await tx.notification.deleteMany({
          where: {
            OR: [{ userId }, { appointmentId: { in: appointmentIds } }],
          },
        });
        await tx.verificationAuditLog.deleteMany({
          where: {
            OR: [
              { actorUserId: userId },
              { shopId: { in: shopIds } },
              { appointmentId: { in: appointmentIds } },
            ],
          },
        });
        await tx.appointment.deleteMany({
          where: { id: { in: appointmentIds } },
        });
        await tx.shopQrCode.updateMany({
          where: { shopId: { in: shopIds } },
          data: { shopId: null, claimedAt: null },
        });
        await tx.shop.deleteMany({ where: { ownerId: userId } });
        await tx.emailOtp.deleteMany({ where: { email: user.email } });
        await tx.user.delete({ where: { id: userId } });
        return [user.photoUrl, ...user.shops.map((shop) => shop.photoUrl)];
      },
      { isolationLevel: 'Serializable' },
    );

    photos.forEach(tryDeleteUpload);
    return { ok: true };
  }
}
