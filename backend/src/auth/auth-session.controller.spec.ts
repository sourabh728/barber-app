import { ExecutionContext, INestApplication, UnauthorizedException, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AccountDeletionService } from '../prisma/account-deletion.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { LegalConsentService } from './legal-consent.service';

jest.mock('@nestjs/passport', () => ({ AuthGuard: () => class AuthGuard {} }));
jest.mock('./auth.service', () => ({ AuthService: class AuthService {} }));

describe('persistent session routes', () => {
  let app: INestApplication;
  const sessions = {
    create: jest.fn().mockResolvedValue({ accessToken: 'access', refreshToken: 'a'.repeat(64) }),
    refresh: jest.fn().mockResolvedValue({ accessToken: 'access' }),
    revoke: jest.fn().mockResolvedValue({ ok: true }),
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: {} },
        { provide: AccountDeletionService, useValue: {} },
        { provide: LegalConsentService, useValue: {} },
        { provide: AuthSessionService, useValue: sessions },
      ],
    }).overrideGuard(JwtAuthGuard).useValue({
      canActivate(context: ExecutionContext) {
        const req = context.switchToHttp().getRequest();
        if (!req.headers.authorization) throw new UnauthorizedException();
        req.user = { userId: 'user-1' };
        return true;
      },
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
  });

  afterAll(async () => { await app.close(); });

  it('requires authentication to create a device session', async () => {
    await request(app.getHttpServer()).post('/auth/session').expect(401);
    await request(app.getHttpServer())
      .post('/auth/session').set('Authorization', 'Bearer test').expect(201);
    expect(sessions.create).toHaveBeenCalledWith('user-1');
  });

  it('validates refresh and sign-out tokens', async () => {
    await request(app.getHttpServer()).post('/auth/session/refresh').send({ refreshToken: 'invalid' }).expect(400);
    await request(app.getHttpServer()).post('/auth/session/logout').send({}).expect(400);
    await request(app.getHttpServer()).post('/auth/session/refresh').send({ refreshToken: 'a'.repeat(64) }).expect(201);
    await request(app.getHttpServer()).post('/auth/session/logout').send({ refreshToken: 'a'.repeat(64) }).expect(201);
    expect(sessions.refresh).toHaveBeenCalledWith('a'.repeat(64));
    expect(sessions.revoke).toHaveBeenCalledWith('a'.repeat(64));
  });
});
