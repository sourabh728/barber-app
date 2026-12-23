import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { UserRole } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { SESSION_IDLE_TIMEOUT_MS } from './auth-session.service';
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
    });
  }

  async validate(payload: { sub: string; email: string; role: UserRole; sid?: string }) {
    if (payload.sid) {
      const now = new Date();
      const session = await this.prisma.authSession.updateMany({
        where: { id: payload.sid, userId: payload.sub, expiresAt: { gt: now } },
        data: { expiresAt: new Date(now.getTime() + SESSION_IDLE_TIMEOUT_MS) },
      });
      if (!session.count) throw new UnauthorizedException('Session revoked.');
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true },
    });
    if (!user) throw new UnauthorizedException('Account no longer exists.');
    return {
      userId: user.id,
      email: user.email,
      role: user.role,
    };
  }
}
