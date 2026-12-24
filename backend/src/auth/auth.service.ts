import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { OAuth2Client } from 'google-auth-library';

import { UserRole } from '../../generated/prisma/enums';
// import { OtpPurpose, UserRole } from '../../generated/prisma/enums';
import { PLATFORM_ADMIN_EMAIL } from '../admin/admin.constants';
import { normalizeLocationName } from '../common/location';
import {
  publicUploadPath,
  tryDeleteUpload,
} from '../common/upload';
import { OtpService } from '../mail/otp.service';
import { PrismaService } from '../prisma/prisma.service';
// import { ForgotPasswordDto } from './dto/forgot-password.dto';
import {
  GoogleIdTokenDto,
  ResetPasswordWithGoogleDto,
} from './dto/google-id-token.dto';
import { GoogleLoginDto, GoogleRoleLoginDto } from './dto/google-login.dto';
import { LoginDto } from './dto/login.dto';
import {
  DEFAULT_SHOP_DESCRIPTION,
  RegisterBarberDto,
} from './dto/register-barber.dto';
import { RegisterDto } from './dto/register.dto';
// import { ResendOtpDto } from './dto/resend-otp.dto';
// import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
// import { VerifyEmailDto } from './dto/verify-email.dto';

const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  photoUrl: true,
  emailVerified: true,
  createdAt: true,
  updatedAt: true,
} as const;

type PublicUser = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: string;
  photoUrl: string | null;
  emailVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly googleClient = new OAuth2Client();

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly otpService: OtpService,
  ) {}

  async register(registerDto: RegisterDto) {
    const { name, email, phone, password, role } = registerDto;
    const normalizedEmail = email.trim().toLowerCase();

    if (normalizedEmail === PLATFORM_ADMIN_EMAIL) {
      throw new ForbiddenException(
        'This email is reserved for the platform administrator.',
      );
    }

    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: normalizedEmail }, ...(phone ? [{ phone }] : [])],
      },
    });

    if (existingUser) {
      throw new ConflictException(
        'User with this email or phone already exists',
      );
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const assignedRole =
      role === UserRole.BARBER ? UserRole.BARBER : UserRole.CUSTOMER;

    const user = await this.prisma.user.create({
      data: {
        name,
        email: normalizedEmail,
        phone,
        password: hashedPassword,
        role: assignedRole,
        // OTP disabled — mark verified for Google-only era.
        emailVerified: true,
      },
      select: publicUserSelect,
    });

    // OTP email verification disabled — Google-only auth.
    // const otp = await this.otpService.issueOtp(
    //   normalizedEmail,
    //   OtpPurpose.EMAIL_VERIFY,
    // );

    return {
      ...user,
      requiresEmailVerification: false,
      // otp,
    };
  }

  async registerBarber(registerBarberDto: RegisterBarberDto) {
    const {
      name,
      email,
      phone,
      password,
      address,
      city,
      state,
      pincode,
      barberCount,
      description,
    } = registerBarberDto;
    const normalizedEmail = email.trim().toLowerCase();

    if (normalizedEmail === PLATFORM_ADMIN_EMAIL) {
      throw new ForbiddenException(
        'This email is reserved for the platform administrator.',
      );
    }

    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: normalizedEmail }, { phone }],
      },
    });

    if (existingUser) {
      throw new ConflictException(
        'User with this email or phone already exists',
      );
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const shopDescription =
      description?.trim() || DEFAULT_SHOP_DESCRIPTION;

    const user = await this.prisma.user.create({
      data: {
        name,
        email: normalizedEmail,
        phone,
        password: hashedPassword,
        role: UserRole.BARBER,
        // OTP disabled — mark verified for Google-only era.
        emailVerified: true,
        shops: {
          create: {
            name,
            description: shopDescription,
            phone,
            email: normalizedEmail,
            address,
            city: normalizeLocationName(city),
            state: normalizeLocationName(state),
            pincode,
            ...(barberCount ? { barberCount } : {}),
          },
        },
      },
      select: {
        ...publicUserSelect,
        shops: {
          select: {
            id: true,
            name: true,
            description: true,
            phone: true,
            email: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            barberCount: true,
            ownerId: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    // OTP email verification disabled — Google-only auth.
    // const otp = await this.otpService.issueOtp(
    //   normalizedEmail,
    //   OtpPurpose.EMAIL_VERIFY,
    // );

    const { shops, ...publicUser } = user;
    const shop = shops[0];

    return {
      ...publicUser,
      shop,
      requiresEmailVerification: false,
      // otp,
    };
  }

  // OTP flow disabled — kept for easy restore.
  /* async verifyEmail(dto: VerifyEmailDto) {
    const { email } = await this.otpService.verifyOtp(
      dto.email,
      OtpPurpose.EMAIL_VERIFY,
      dto.otp,
    );

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: publicUserSelect,
    });

    if (!user) {
      throw new UnauthorizedException('Account not found for this email.');
    }

    if (user.emailVerified) {
      return {
        message: 'Email is already verified. You can sign in.',
        email: user.email,
        role: user.role,
      };
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true },
    });

    return {
      message: 'Email verified successfully. You can sign in now.',
      email: user.email,
      role: user.role,
    };
  }

  async resendEmailVerification(dto: ResendOtpDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, emailVerified: true },
    });

    if (!user) {
      // Avoid account enumeration.
      return {
        message: 'If an account exists for this email, a code has been sent.',
      };
    }

    if (user.emailVerified) {
      return {
        message: 'Email is already verified. You can sign in.',
      };
    }

    const otp = await this.otpService.issueOtp(email, OtpPurpose.EMAIL_VERIFY);
    return {
      message: 'A new verification code has been sent.',
      otp,
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (!user) {
      return {
        message: 'If an account exists for this email, a code has been sent.',
      };
    }

    const otp = await this.otpService.issueOtp(
      email,
      OtpPurpose.PASSWORD_RESET,
    );

    return {
      message: 'If an account exists for this email, a code has been sent.',
      otp,
    };
  }

  async resetPassword(dto: ResetPasswordDto) {
    const { email } = await this.otpService.verifyOtp(
      dto.email,
      OtpPurpose.PASSWORD_RESET,
      dto.otp,
    );

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (!user) {
      throw new UnauthorizedException('Account not found for this email.');
    }

    const hashedPassword = await bcrypt.hash(dto.newPassword, 10);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        password: hashedPassword,
        // Completing reset via verified email also confirms the address.
        emailVerified: true,
      },
    });

    return {
      message: 'Password updated successfully. You can sign in now.',
      email,
    };
  }
  */

  async login(loginDto: LoginDto) {
    const email = loginDto.email.trim().toLowerCase();
    const { password } = loginDto;

    const user = await this.prisma.user.findUnique({
      where: { email },
    });

    if (!user) {
      this.logger.warn(`Login failed (unknown email): ${email}`);
      throw new UnauthorizedException('Invalid email or password');
    }

    const passwordMatches = await bcrypt.compare(password, user.password);

    if (!passwordMatches) {
      this.logger.warn(
        `Login failed (bad password): ${email} role=${user.role}`,
      );
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.emailVerified) {
      this.logger.warn(`Login blocked (email not verified): ${email}`);
      throw new ForbiddenException({
        message: 'Please verify your email before signing in.',
        code: 'EMAIL_NOT_VERIFIED',
        email: user.email,
      });
    }

    this.logger.log(
      `Login ok: ${email} role=${user.role} id=${user.id}`,
    );
    return this.issueAuthResponse(user);
  }

  async lookupAccountByGoogle(dto: GoogleIdTokenDto) {
    const { email } = await this.verifyGoogleIdToken(dto.idToken);

    // Forgot-password recovery is limited to the platform admin inbox only.
    if (email !== PLATFORM_ADMIN_EMAIL) {
      return {
        exists: false as const,
        email,
        message:
          'Password reset emails are only sent to the platform admin account. Customers and barbers can sign in with Google.',
      };
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { email: true, role: true },
    });

    if (!user || user.role !== UserRole.ADMIN) {
      return {
        exists: false as const,
        email,
        message:
          'Password reset emails are only sent to the platform admin account.',
      };
    }

    return {
      exists: true as const,
      email: user.email,
      role: user.role,
    };
  }

  async resetPasswordWithGoogle(dto: ResetPasswordWithGoogleDto) {
    const { email } = await this.verifyGoogleIdToken(dto.idToken);

    if (email !== PLATFORM_ADMIN_EMAIL) {
      throw new ForbiddenException(
        'Password reset is only available for the platform admin account.',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, role: true },
    });

    if (!user || user.role !== UserRole.ADMIN) {
      throw new NotFoundException(
        'Password reset is only available for the platform admin account.',
      );
    }

    const hashedPassword = await bcrypt.hash(dto.newPassword, 10);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          emailVerified: true,
        },
      });
      await tx.authSession.deleteMany({ where: { userId: user.id } });
    });

    return {
      message: 'Password updated successfully. You can sign in now.',
      email: user.email,
    };
  }

  async signInWithGoogle(dto: GoogleIdTokenDto) {
    const { email, name } = await this.verifyGoogleIdToken(dto.idToken);
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: publicUserSelect,
    });

    if (!user) {
      if (email === PLATFORM_ADMIN_EMAIL) {
        throw new ForbiddenException(
          'This email is reserved for the platform administrator. Sign in with email and password.',
        );
      }

      return { found: false as const, email, name };
    }

    const verifiedUser = user.emailVerified
      ? user
      : await this.prisma.user.update({
          where: { id: user.id },
          data: { emailVerified: true },
          select: publicUserSelect,
        });

    return {
      found: true as const,
      ...(await this.issueAuthResponse(verifiedUser)),
    };
  }

  async signInOrRegisterWithGoogle(dto: GoogleRoleLoginDto) {
    const { email, name } = await this.verifyGoogleIdToken(dto.idToken);
    if (email === PLATFORM_ADMIN_EMAIL) {
      throw new ForbiddenException(
        'Use login with password for the platform administrator account.',
      );
    }

    const hashedPassword = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
    let user: PublicUser;
    try {
      user = await this.prisma.user.upsert({
        where: { email },
        create: {
          email,
          name: name || email.split('@')[0],
          password: hashedPassword,
          hasPassword: false,
          role: dto.role,
          emailVerified: true,
        },
        update: {},
        select: publicUserSelect,
      });
    } catch (error: unknown) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'P2002'
      ) {
        throw error;
      }
      const existing = await this.prisma.user.findUnique({
        where: { email },
        select: publicUserSelect,
      });
      if (!existing) throw error;
      user = existing;
    }

    if (user.role !== dto.role) {
      if (user.role === UserRole.BARBER) {
        throw new ForbiddenException(
          'You are a registered barber. Please use Barber login.',
        );
      }
      if (user.role === UserRole.CUSTOMER) {
        throw new ForbiddenException(
          'You are a registered customer. Please use Customer login.',
        );
      }
      throw new ForbiddenException('Use login with password for this account.');
    }

    const verifiedUser = user.emailVerified
      ? user
      : await this.prisma.user.update({
          where: { id: user.id },
          data: { emailVerified: true },
          select: publicUserSelect,
        });
    return this.issueAuthResponse(verifiedUser);
  }

  async loginWithGoogle(googleLoginDto: GoogleLoginDto) {
    const { email, name: googleName } = await this.verifyGoogleIdToken(
      googleLoginDto.idToken,
    );

    const requestedRole =
      googleLoginDto.role === UserRole.BARBER
        ? UserRole.BARBER
        : UserRole.CUSTOMER;

    const existingUser = await this.prisma.user.findUnique({
      where: { email },
      select: publicUserSelect,
    });

    if (existingUser) {
      const updatedUser = await this.prisma.user.update({
        where: { email },
        data: {
          emailVerified: true,
          ...(existingUser.role !== requestedRole &&
          existingUser.role !== UserRole.ADMIN
            ? { role: requestedRole }
            : {}),
        },
        select: publicUserSelect,
      });

      return this.issueAuthResponse(updatedUser);
    }

    if (email === PLATFORM_ADMIN_EMAIL) {
      throw new ForbiddenException(
        'This email is reserved for the platform administrator. Sign in with email and password.',
      );
    }

    const hashedPassword = await bcrypt.hash(
      randomBytes(32).toString('hex'),
      10,
    );
    const name = googleName || email.split('@')[0];

    const user = await this.prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        role: requestedRole,
        emailVerified: true,
      },
      select: publicUserSelect,
    });

    return this.issueAuthResponse(user);
  }

  private async verifyGoogleIdToken(idToken: string) {
    const audiences = this.getGoogleAudiences();

    if (audiences.length === 0) {
      throw new ServiceUnavailableException(
        'Google Sign-In is not configured on the server.',
      );
    }

    let payload:
      | { email?: string; email_verified?: boolean | string; name?: string }
      | undefined;

    try {
      const ticket = await this.googleClient.verifyIdToken({
        idToken,
        audience: audiences,
      });
      payload = ticket.getPayload();
    } catch (error) {
      const details = error instanceof Error ? error.message : '';
      this.logger.warn(
        `Google ID token verification failed${details ? `: ${details}` : ''}`,
      );

      if (/audience|recipient/i.test(details)) {
        throw new UnauthorizedException(
          'Google token was issued for a different client ID.',
        );
      }

      throw new UnauthorizedException(
        'Google could not verify this sign-in. Please try again.',
      );
    }

    const email = payload?.email?.trim().toLowerCase();
    const emailVerified =
      payload?.email_verified === true || payload?.email_verified === 'true';

    if (!email || !emailVerified) {
      throw new UnauthorizedException('Google account email is not verified.');
    }

    return {
      email,
      name: payload?.name?.trim() || undefined,
    };
  }

  private getGoogleAudiences(): string[] {
    const combined = this.configService.get<string>('GOOGLE_CLIENT_IDS') ?? '';
    const individual = [
      this.configService.get<string>('GOOGLE_WEB_CLIENT_ID'),
      this.configService.get<string>('GOOGLE_IOS_CLIENT_ID'),
      this.configService.get<string>('GOOGLE_ANDROID_CLIENT_ID'),
    ];

    return [...combined.split(','), ...individual]
      .map((value) => value?.trim())
      .filter((value): value is string => Boolean(value));
  }

  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        ...publicUserSelect,
        hasPassword: true,
        shops: {
          select: {
            id: true,
            name: true,
            description: true,
            phone: true,
            email: true,
            address: true,
            city: true,
            state: true,
            pincode: true,
            barberCount: true,
            photoUrl: true,
            ownerId: true,
            createdAt: true,
            updatedAt: true,
          },
          take: 1,
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    const { shops, ...publicUser } = user;

    return {
      userId: publicUser.id,
      id: publicUser.id,
      name: publicUser.name,
      email: publicUser.email,
      phone: publicUser.phone,
      hasPassword: publicUser.hasPassword,
      role: publicUser.role,
      photoUrl: publicUser.photoUrl,
      emailVerified: publicUser.emailVerified,
      createdAt: publicUser.createdAt,
      updatedAt: publicUser.updatedAt,
      shop: shops[0] ?? null,
    };
  }

  async updateProfilePhoto(userId: string, filename: string) {
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, photoUrl: true },
    });

    if (!existing) {
      throw new UnauthorizedException('User not found');
    }

    const photoUrl = publicUploadPath('profiles', filename);
    tryDeleteUpload(existing.photoUrl);

    await this.prisma.user.update({
      where: { id: userId },
      data: { photoUrl },
    });

    return this.getProfile(userId);
  }

  async updateProfile(userId: string, updateProfileDto: UpdateProfileDto) {
    const existing = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, phone: true },
    });

    if (!existing) {
      throw new UnauthorizedException('User not found');
    }

    const nextEmail = updateProfileDto.email?.trim().toLowerCase();
    const nextPhone = updateProfileDto.phone?.trim();
    const nextName = updateProfileDto.name?.trim();

    if (nextEmail && nextEmail !== existing.email) {
      const emailTaken = await this.prisma.user.findFirst({
        where: {
          email: nextEmail,
          NOT: { id: userId },
        },
        select: { id: true },
      });

      if (emailTaken) {
        throw new ConflictException('Email is already in use');
      }
    }

    if (nextPhone && nextPhone !== existing.phone) {
      const phoneTaken = await this.prisma.user.findFirst({
        where: {
          phone: nextPhone,
          NOT: { id: userId },
        },
        select: { id: true },
      });

      if (phoneTaken) {
        throw new ConflictException('Phone is already in use');
      }
    }

    const data: {
      name?: string;
      email?: string;
      phone?: string;
      password?: string;
      hasPassword?: boolean;
      emailVerified?: boolean;
    } = {};

    if (nextName) {
      data.name = nextName;
    }

    if (nextEmail) {
      data.email = nextEmail;
      if (nextEmail !== existing.email) {
        data.emailVerified = false;
      }
    }

    if (typeof updateProfileDto.phone === 'string' && nextPhone) {
      data.phone = nextPhone;
    }

    if (updateProfileDto.password) {
      data.password = await bcrypt.hash(updateProfileDto.password, 10);
      data.hasPassword = true;
    }

    if (Object.keys(data).length === 0) {
      return this.getProfile(userId);
    }

    if (data.password) {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: userId }, data });
        await tx.authSession.deleteMany({ where: { userId } });
      });
    } else {
      await this.prisma.user.update({ where: { id: userId }, data });
    }

    // OTP disabled — do not send verification codes on email change.
    // if (data.emailVerified === false && nextEmail) {
    //   await this.otpService.issueOtp(nextEmail, OtpPurpose.EMAIL_VERIFY);
    // }

    return this.getProfile(userId);
  }

  private async issueAuthResponse(user: PublicUser) {
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    return {
      accessToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: user.role,
        photoUrl: user.photoUrl,
        emailVerified: user.emailVerified,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    };
  }
}
