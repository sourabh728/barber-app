import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { UserRole } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { JwtStrategy } from './jwt.strategy';

jest.mock('@nestjs/config', () => ({ ConfigService: class ConfigService {} }));
jest.mock('@nestjs/passport', () => ({
  PassportStrategy: () => class PassportStrategy {},
}));

describe('JwtStrategy', () => {
  const findUnique = jest.fn();
  let strategy: JwtStrategy;

  beforeEach(async () => {
    jest.resetAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: { getOrThrow: () => 'test-secret' },
        },
        { provide: PrismaService, useValue: { user: { findUnique } } },
      ],
    }).compile();
    strategy = module.get(JwtStrategy);
  });

  it('rejects a token after its account is deleted', async () => {
    findUnique.mockResolvedValue(null);
    await expect(
      strategy.validate({
        sub: 'deleted',
        email: 'old@example.com',
        role: UserRole.CUSTOMER,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('uses the current account role rather than a stale token role', async () => {
    findUnique.mockResolvedValue({
      id: 'user',
      email: 'new@example.com',
      role: UserRole.CUSTOMER,
    });
    await expect(
      strategy.validate({
        sub: 'user',
        email: 'old@example.com',
        role: UserRole.ADMIN,
      }),
    ).resolves.toEqual({
      userId: 'user',
      email: 'new@example.com',
      role: UserRole.CUSTOMER,
    });
  });
});
