import { ShopService } from './shop.service';

it('requires an existing low-priced service to be raised to ₹30 when edited', async () => {
  const existing = {
    id: 'service',
    shopId: 'shop',
    name: 'Existing service',
    priceInr: 20,
    durationMin: 30,
    active: true,
    sortOrder: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const prisma = {
    shop: { findFirst: jest.fn().mockResolvedValue({ id: 'shop' }) },
    shopService: {
      findFirst: jest.fn().mockResolvedValue(existing),
      update: jest.fn().mockResolvedValue({ ...existing, priceInr: 30 }),
    },
  };
  const service = new ShopService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
  );

  await expect(
    service.updateMyService('owner', 'service', { name: 'Updated' }),
  ).rejects.toThrow('Service price must be at least ₹30');
  expect(prisma.shopService.update).not.toHaveBeenCalled();

  await expect(
    service.updateMyService('owner', 'service', { priceInr: 30 }),
  ).resolves.toMatchObject({ priceInr: 30 });
});
