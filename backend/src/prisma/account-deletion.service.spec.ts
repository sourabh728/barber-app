import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { UserRole } from '../../generated/prisma/enums';
import { AccountDeletionService } from './account-deletion.service';
import { PrismaService } from './prisma.service';

describe('AccountDeletionService', () => {
  const tx = {
    user: { findUnique: jest.fn(), delete: jest.fn() },
    appointment: { findMany: jest.fn(), deleteMany: jest.fn() },
    notification: { deleteMany: jest.fn() },
    verificationAuditLog: { deleteMany: jest.fn() },
    shopQrCode: { updateMany: jest.fn() },
    shop: { deleteMany: jest.fn() },
    emailOtp: { deleteMany: jest.fn() },
  };
  let service: AccountDeletionService;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        AccountDeletionService,
        {
          provide: PrismaService,
          useValue: {
            $transaction: (fn: (value: typeof tx) => unknown) => fn(tx),
          },
        },
      ],
    }).compile();
    service = module.get(AccountDeletionService);
  });

  it.each([UserRole.CUSTOMER, UserRole.BARBER])(
    'deletes the %s account and related records',
    async (role) => {
      tx.user.findUnique.mockResolvedValue({
        id: 'user',
        email: 'user@example.com',
        role,
        photoUrl: null,
        shops: role === UserRole.BARBER ? [{ id: 'shop', photoUrl: null }] : [],
      });
      tx.appointment.findMany.mockResolvedValue([{ id: 'booking' }]);
      await expect(service.deleteAccount('user')).resolves.toEqual({
        ok: true,
      });
      const shopIds = role === UserRole.BARBER ? ['shop'] : [];
      expect(tx.appointment.findMany).toHaveBeenCalledWith({
        where: { OR: [{ customerId: 'user' }, { shopId: { in: shopIds } }] },
        select: { id: true },
      });
      expect(tx.notification.deleteMany).toHaveBeenCalledWith({
        where: {
          OR: [{ userId: 'user' }, { appointmentId: { in: ['booking'] } }],
        },
      });
      expect(tx.verificationAuditLog.deleteMany).toHaveBeenCalledWith({
        where: {
          OR: [
            { actorUserId: 'user' },
            { shopId: { in: shopIds } },
            { appointmentId: { in: ['booking'] } },
          ],
        },
      });
      expect(tx.appointment.deleteMany).toHaveBeenCalledWith({
        where: { id: { in: ['booking'] } },
      });
      expect(tx.shopQrCode.updateMany).toHaveBeenCalledWith({
        where: { shopId: { in: shopIds } },
        data: { shopId: null, claimedAt: null },
      });
      expect(tx.shop.deleteMany).toHaveBeenCalledWith({
        where: { ownerId: 'user' },
      });
      expect(tx.emailOtp.deleteMany).toHaveBeenCalledWith({
        where: { email: 'user@example.com' },
      });
      expect(tx.user.delete).toHaveBeenCalledWith({ where: { id: 'user' } });
    },
  );

  it('refuses to delete an administrator or a missing account', async () => {
    tx.user.findUnique
      .mockResolvedValueOnce({ role: UserRole.ADMIN })
      .mockResolvedValueOnce(null);
    await expect(service.deleteAccount('admin')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.deleteAccount('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(tx.user.delete).not.toHaveBeenCalled();
  });

  it('propagates database failures without deleting the user', async () => {
    tx.user.findUnique.mockResolvedValue({
      id: 'user',
      role: UserRole.CUSTOMER,
      shops: [],
    });
    tx.appointment.findMany.mockRejectedValue(
      new Error('database unavailable'),
    );
    await expect(service.deleteAccount('user')).rejects.toThrow(
      'database unavailable',
    );
    expect(tx.user.delete).not.toHaveBeenCalled();
  });
});
