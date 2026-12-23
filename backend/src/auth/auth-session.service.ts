import { createHash, randomBytes } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';

export const SESSION_IDLE_TIMEOUT_MS = 365 * 24 * 60 * 60 * 1000;
const ACCESS_TOKEN_SECONDS = 60 * 60;

function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class AuthSessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async create(userId: string) {
    const refreshToken = randomBytes(32).toString('hex');
    const session = await this.prisma.authSession.create({
      data: {
        userId,
        tokenHash: hashToken(refreshToken),
        expiresAt: new Date(Date.now() + SESSION_IDLE_TIMEOUT_MS),
      },
      include: { user: { select: { id: true, email: true, role: true } } },
    });
    return { refreshToken, accessToken: await this.signAccessToken(session) };
  }

  async refresh(refreshToken: string) {
    const now = new Date();
    const tokenHash = hashToken(refreshToken);
    const updated = await this.prisma.authSession.updateMany({
      where: { tokenHash, expiresAt: { gt: now } },
      data: { expiresAt: new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS) },
    });
    if (updated.count !== 1) throw new UnauthorizedException('Session expired.');
    const session = await this.prisma.authSession.findUnique({
      where: { tokenHash },
      include: { user: { select: { id: true, email: true, role: true } } },
    });
    if (!session) throw new UnauthorizedException('Session revoked.');
    return { accessToken: await this.signAccessToken(session) };
  }

  async revoke(refreshToken: string) {
    await this.prisma.authSession.deleteMany({
      where: { tokenHash: hashToken(refreshToken) },
    });
    return { ok: true };
  }

  private signAccessToken(session: {
    id: string;
    user: { id: string; email: string; role: string };
  }) {
    return this.jwt.signAsync(
      { sub: session.user.id, email: session.user.email, role: session.user.role, sid: session.id },
      { expiresIn: ACCESS_TOKEN_SECONDS },
    );
  }
}
