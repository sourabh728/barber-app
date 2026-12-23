import {
  ExecutionContext,
  INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { UserRole } from '../../generated/prisma/enums';
import { AdminController } from '../admin/admin.controller';
import { AdminService } from '../admin/admin.service';
import { AccountDeletionService } from '../prisma/account-deletion.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthSessionService } from './auth-session.service';
import { LegalConsentService } from './legal-consent.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { RolesGuard } from './guards/roles.guard';

jest.mock('@nestjs/passport', () => ({ AuthGuard: () => class AuthGuard {} }));
jest.mock('./auth.service', () => ({ AuthService: class AuthService {} }));
jest.mock('../admin/admin.service', () => ({
  AdminService: class AdminService {},
}));

describe('account deletion routes', () => {
  let app: INestApplication;
  let server: App;
  const deleteAccount = jest.fn().mockResolvedValue({ ok: true });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AuthController, AdminController],
      providers: [
        RolesGuard,
        { provide: AuthService, useValue: {} },
        { provide: AuthSessionService, useValue: {} },
        { provide: LegalConsentService, useValue: {} },
        { provide: AdminService, useValue: {} },
        { provide: AccountDeletionService, useValue: { deleteAccount } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest<{
            headers: { 'x-test-role'?: string };
            user?: { userId: string; role: string };
          }>();
          const role = req.headers['x-test-role'];
          if (!role) throw new UnauthorizedException();
          req.user = { userId: 'caller', role };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
    server = app.getHttpServer() as App;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => deleteAccount.mockClear());

  it('requires authentication and only deletes the caller for self-deletion', async () => {
    await request(server).delete('/auth/me').expect(401);
    await request(server)
      .delete('/auth/me')
      .set('x-test-role', UserRole.CUSTOMER)
      .expect(200);
    expect(deleteAccount).toHaveBeenCalledWith('caller');
  });

  it('only allows administrators to delete another account', async () => {
    await request(server).delete('/admin/accounts/target').expect(401);
    await request(server)
      .delete('/admin/accounts/target')
      .set('x-test-role', UserRole.BARBER)
      .expect(403);
    await request(server)
      .delete('/admin/accounts/target')
      .set('x-test-role', UserRole.CUSTOMER)
      .expect(403);
    expect(deleteAccount).not.toHaveBeenCalled();
    await request(server)
      .delete('/admin/accounts/target')
      .set('x-test-role', UserRole.ADMIN)
      .expect(200);
    expect(deleteAccount).toHaveBeenCalledWith('target');
  });
});
