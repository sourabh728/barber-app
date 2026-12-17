import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { RouteTransfersService } from './route-transfers.service';

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));

describe('manual cancellation settlements', () => {
  it('records each kind only once and trims the payment reference', async () => {
    const updateMany = jest
      .fn<
        Promise<{ count: number }>,
        [
          {
            where: {
              id: string;
              refundRecordedAt?: null;
              barberRecordedAt?: null;
            };
            data: { refundReference?: string; barberReference?: string };
          },
        ]
      >()
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const prisma = {
      cancellationSettlement: { updateMany },
    } as unknown as PrismaService;
    const service = new RouteTransfersService(prisma, new ConfigService());

    await service.recordCancellationSettlement(
      'settlement',
      { kind: 'refund', reference: ' refund-id ' },
      'admin',
    );
    await service.recordCancellationSettlement(
      'settlement',
      { kind: 'barber', reference: ' upi-id ' },
      'admin',
    );
    expect(updateMany.mock.calls[0]?.[0]).toMatchObject({
      where: { id: 'settlement', refundRecordedAt: null },
      data: { refundReference: 'refund-id' },
    });
    expect(updateMany.mock.calls[1]?.[0]).toMatchObject({
      where: { id: 'settlement', barberRecordedAt: null },
      data: { barberReference: 'upi-id' },
    });
    await expect(
      service.recordCancellationSettlement(
        'settlement',
        { kind: 'refund', reference: 'again' },
        'admin',
      ),
    ).rejects.toThrow('already recorded');
    await expect(
      service.recordCancellationSettlement(
        'settlement',
        { kind: 'refund', reference: '  ' },
        'admin',
      ),
    ).rejects.toThrow('Enter the payment reference');
  });
});
