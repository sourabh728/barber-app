import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import type { RouteAccount } from '../../generated/prisma/client';
import { UserRole } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';
import { SubmitRouteAccountDto } from './route-account.dto';

type StoredDetails = SubmitRouteAccountDto;

function productDetails(value: unknown, expectedVpa: string) {
  if (typeof value !== 'object' || value === null) {
    return { productId: null, activation: null, verification: null };
  }
  const productId =
    'id' in value &&
    typeof value.id === 'string' &&
    /^acc_prd_[A-Za-z0-9]+$/.test(value.id)
      ? value.id
      : null;
  const activation =
    'activation_status' in value && typeof value.activation_status === 'string'
      ? value.activation_status
      : null;
  const active =
    'active_configuration' in value &&
    typeof value.active_configuration === 'object' &&
    value.active_configuration !== null
      ? value.active_configuration
      : null;
  const settlements =
    active &&
    'settlement_accounts' in active &&
    Array.isArray(active.settlement_accounts)
      ? (active.settlement_accounts as unknown[])
      : [];
  const first = settlements[0];
  const upi =
    typeof first === 'object' &&
    first !== null &&
    'method' in first &&
    first.method === 'upi' &&
    'upi' in first &&
    typeof first.upi === 'object' &&
    first.upi !== null
      ? first.upi
      : null;
  const matched =
    upi &&
    'vpa' in upi &&
    typeof upi.vpa === 'string' &&
    upi.vpa.toLowerCase() === expectedVpa.toLowerCase();
  const verification =
    matched &&
    typeof first === 'object' &&
    first !== null &&
    'active' in first &&
    first.active === true &&
    'verification_status' in first &&
    typeof first.verification_status === 'string'
      ? first.verification_status
      : null;
  return { productId, activation, verification };
}

@Injectable()
export class RouteAccountsService {
  private readonly logger = new Logger(RouteAccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private encryptionKey() {
    const encoded = this.config
      .get<string>('ROUTE_ONBOARDING_ENCRYPTION_KEY')
      ?.trim();
    if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) {
      throw new ServiceUnavailableException(
        'Route onboarding encryption is not configured.',
      );
    }
    const key = Buffer.from(encoded, 'base64');
    if (key.length !== 32) {
      throw new ServiceUnavailableException(
        'Route onboarding encryption is not configured.',
      );
    }
    return key;
  }

  private encrypt(details: StoredDetails) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey(), iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(details), 'utf8'),
      cipher.final(),
    ]);
    return [iv, cipher.getAuthTag(), ciphertext]
      .map((part) => part.toString('base64'))
      .join('.');
  }

  private decrypt(value: string): StoredDetails {
    const [iv, tag, ciphertext, extra] = value.split('.');
    if (!iv || !tag || !ciphertext || extra) {
      throw new ServiceUnavailableException(
        'Stored onboarding details are invalid.',
      );
    }
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.encryptionKey(),
        Buffer.from(iv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(tag, 'base64'));
      return JSON.parse(
        Buffer.concat([
          decipher.update(Buffer.from(ciphertext, 'base64')),
          decipher.final(),
        ]).toString('utf8'),
      ) as StoredDetails;
    } catch (error) {
      this.logger.error('Could not decrypt Route onboarding details', error);
      throw new ServiceUnavailableException(
        'Could not read onboarding details. Contact support.',
      );
    }
  }

  private publicRecord<
    T extends { encryptedDetails: string; idempotencyKey: string },
  >(record: T) {
    const { encryptedDetails, idempotencyKey, ...visible } = record;
    if (!idempotencyKey) {
      throw new ServiceUnavailableException(
        'Stored onboarding details are invalid.',
      );
    }
    return { ...visible, details: this.decrypt(encryptedDetails) };
  }

  async mine(ownerId: string) {
    const account = await this.prisma.routeAccount.findUnique({
      where: { ownerId },
    });
    return account ? this.publicRecord(account) : null;
  }

  async submit(ownerId: string, dto: SubmitRouteAccountDto) {
    const encryptedDetails = this.encrypt(dto);
    const account = await this.prisma.$transaction(async (tx) => {
      const previous = await tx.routeAccount.findUnique({ where: { ownerId } });
      if (
        previous?.razorpayAccountId ||
        previous?.state === 'CREATING' ||
        previous?.state === 'RETRY_CREATION'
      ) {
        throw new ConflictException(
          'This submission is already being created or linked. Contact support before changing it.',
        );
      }
      let saved: RouteAccount;
      if (previous) {
        const updated = await tx.routeAccount.updateMany({
          where: {
            id: previous.id,
            revision: previous.revision,
            state: { in: ['IN_REVIEW', 'REJECTED'] },
          },
          data: {
            encryptedDetails,
            revision: { increment: 1 },
            state: 'IN_REVIEW',
            idempotencyKey: randomUUID(),
            rejectionReason: null,
            submittedAt: new Date(),
          },
        });
        if (updated.count !== 1)
          throw new ConflictException(
            'This submission changed. Refresh and try again.',
          );
        saved = await tx.routeAccount.findUniqueOrThrow({ where: { ownerId } });
      } else {
        saved = await tx.routeAccount.create({
          data: { ownerId, encryptedDetails, idempotencyKey: randomUUID() },
        });
      }
      const [owner, admins] = await Promise.all([
        tx.user.findUniqueOrThrow({
          where: { id: ownerId },
          select: { name: true, role: true },
        }),
        tx.user.findMany({
          where: { role: UserRole.ADMIN },
          select: { id: true },
        }),
      ]);
      if (owner.role === UserRole.BARBER) {
        if (!admins.length)
          throw new ServiceUnavailableException(
            'No administrator is available to review this account.',
          );
        await tx.notification.createMany({
          data: admins.map((admin) => ({
            userId: admin.id,
            title: 'Linked account needs review',
            body: `${owner.name} submitted linked account details for review.`,
            href: '/admin/payment-methods',
          })),
        });
      }
      return saved;
    });
    return this.publicRecord(account);
  }

  async list() {
    const accounts = await this.prisma.routeAccount.findMany({
      where: { owner: { role: UserRole.BARBER } },
      include: {
        owner: {
          select: {
            name: true,
            email: true,
            shops: { select: { name: true } },
          },
        },
      },
      orderBy: { submittedAt: 'desc' },
    });
    return accounts.map((account) => this.publicRecord(account));
  }

  async reject(id: string, revision: number, reason: string) {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.routeAccount.updateMany({
        where: { id, revision, state: 'IN_REVIEW', razorpayAccountId: null },
        data: { state: 'REJECTED', rejectionReason: reason.trim() },
      });
      if (updated.count !== 1)
        throw new ConflictException(
          'This submission changed. Refresh and try again.',
        );
      const account = await tx.routeAccount.findUniqueOrThrow({
        where: { id },
        select: { ownerId: true },
      });
      await tx.notification.create({
        data: {
          userId: account.ownerId,
          title: 'Linked account details need updating',
          body: `An administrator requested changes: ${reason.trim()}`,
          href: '/barber/payment-method',
        },
      });
    });
    return { ok: true };
  }

  async create(id: string, revision: number) {
    const stale = new Date(Date.now() - 60_000);
    const claimed = await this.prisma.routeAccount.updateMany({
      where: {
        id,
        revision,
        razorpayAccountId: null,
        OR: [
          { state: { in: ['IN_REVIEW', 'RETRY_CREATION'] } },
          { state: 'CREATING', creationStartedAt: { lt: stale } },
        ],
      },
      data: { state: 'CREATING', creationStartedAt: new Date() },
    });
    if (claimed.count !== 1)
      throw new ConflictException(
        'This submission changed or account creation is already in progress.',
      );
    const account = await this.prisma.routeAccount.findUniqueOrThrow({
      where: { id },
    });
    try {
      const details = this.decrypt(account.encryptedDetails);
      const keyId = this.config.get<string>('RAZORPAY_KEY_ID')?.trim();
      const secret = this.config.get<string>('RAZORPAY_KEY_SECRET')?.trim();
      if (!keyId || !secret)
        throw new ServiceUnavailableException(
          'Razorpay credentials are not configured.',
        );
      if (keyId.startsWith('rzp_test_')) {
        throw new BadRequestException(
          'Razorpay VPA linked accounts require live-mode credentials.',
        );
      }
      const legalInfo = {
        ...(details.pan ? { pan: details.pan.toUpperCase() } : {}),
        ...(details.gst ? { gst: details.gst.toUpperCase() } : {}),
        ...(details.cin ? { cin: details.cin.toUpperCase() } : {}),
      };
      const response = await fetch('https://api.razorpay.com/v2/accounts', {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: {
          Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': account.idempotencyKey,
        },
        body: JSON.stringify({
          type: 'route',
          tnc_accepted: details.tncAccepted,
          reference_id: `route_${account.id.replace(/-/g, '')}_${account.revision}`,
          legal_business_name: details.legalBusinessName,
          business_type: details.businessType,
          email: details.email,
          phone: details.phone,
          ...(Object.keys(legalInfo).length ? { legal_info: legalInfo } : {}),
          settlement_accounts: [
            {
              method: 'upi',
              upi: {
                vpa: details.upiId,
                beneficiary_name: details.beneficiaryName,
                currency: 'INR',
                is_default: true,
              },
            },
          ],
        }),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        this.logger.warn(
          `Route account creation failed with HTTP ${response.status}`,
        );
        const apiError =
          typeof result === 'object' &&
          result !== null &&
          'error' in result &&
          typeof result.error === 'object' &&
          result.error !== null
            ? result.error
            : null;
        const reason =
          apiError &&
          'reason' in apiError &&
          typeof apiError.reason === 'string' &&
          /^[a-z][a-z0-9_]{0,79}$/.test(apiError.reason)
            ? apiError.reason
            : null;
        const field =
          apiError &&
          'field' in apiError &&
          typeof apiError.field === 'string' &&
          /^[a-z][a-z0-9_.[\]]{0,119}$/.test(apiError.field)
            ? apiError.field
            : null;
        const context = [reason, field].filter(Boolean).join(', ');
        const rejection = `Razorpay rejected this submission (HTTP ${response.status}${context ? `: ${context}` : ''}). Check the submitted details and try again.`;
        if (
          response.status >= 400 &&
          response.status < 500 &&
          ![409, 429].includes(response.status)
        ) {
          await this.prisma.routeAccount.updateMany({
            where: { id, revision, state: 'CREATING', razorpayAccountId: null },
            data: { state: 'REJECTED', rejectionReason: rejection },
          });
        }
        throw new BadGatewayException(rejection);
      }
      if (
        typeof result !== 'object' ||
        result === null ||
        !('id' in result) ||
        typeof result.id !== 'string' ||
        !/^acc_[A-Za-z0-9]+$/.test(result.id)
      ) {
        throw new BadGatewayException(
          'Razorpay returned an invalid linked account response. Retry safely.',
        );
      }
      const product = productDetails(
        'product_config' in result ? result.product_config : null,
        details.upiId,
      );
      const saved = await this.prisma.routeAccount.update({
        where: { id },
        data: {
          razorpayAccountId: result.id,
          razorpayProductId: product.productId,
          activationStatus: product.activation,
          verificationStatus: product.verification,
          state: 'NAME_MATCH_REQUIRED',
        },
      });
      return this.publicRecord(saved);
    } catch (error) {
      await this.prisma.routeAccount.updateMany({
        where: { id, revision, state: 'CREATING', razorpayAccountId: null },
        data: { state: 'RETRY_CREATION' },
      });
      if (
        error instanceof BadGatewayException ||
        error instanceof BadRequestException ||
        error instanceof ServiceUnavailableException
      )
        throw error;
      this.logger.error('Route account creation failed', error);
      throw new BadGatewayException(
        'Could not reach Razorpay. Retry this same submission safely.',
      );
    }
  }

  async refresh(id: string, revision: number) {
    const account = await this.prisma.routeAccount.findUnique({
      where: { id },
    });
    if (!account) throw new NotFoundException('Linked account not found.');
    if (
      account.revision !== revision ||
      account.state !== 'NAME_MATCH_REQUIRED'
    ) {
      throw new ConflictException(
        'This linked account changed. Refresh and try again.',
      );
    }
    if (!account.razorpayAccountId || !account.razorpayProductId) {
      throw new ConflictException(
        'Razorpay did not provide a product ID. Contact support for reconciliation.',
      );
    }
    const keyId = this.config.get<string>('RAZORPAY_KEY_ID')?.trim();
    const secret = this.config.get<string>('RAZORPAY_KEY_SECRET')?.trim();
    if (!keyId || !secret)
      throw new ServiceUnavailableException(
        'Razorpay credentials are not configured.',
      );
    let response: Response;
    try {
      response = await fetch(
        `https://api.razorpay.com/v2/accounts/${encodeURIComponent(account.razorpayAccountId)}/products/${encodeURIComponent(account.razorpayProductId)}`,
        {
          signal: AbortSignal.timeout(15_000),
          headers: {
            Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString('base64')}`,
          },
        },
      );
    } catch (error) {
      this.logger.error('Could not refresh Route product configuration', error);
      throw new BadGatewayException('Could not reach Razorpay. Try again.');
    }
    const result: unknown = await response.json().catch(() => null);
    if (
      !response.ok ||
      typeof result !== 'object' ||
      result === null ||
      !('id' in result) ||
      result.id !== account.razorpayProductId ||
      !('account_id' in result) ||
      result.account_id !== account.razorpayAccountId
    ) {
      throw new BadGatewayException(
        `Could not refresh the Razorpay account (HTTP ${response.status}).`,
      );
    }
    const product = productDetails(
      result,
      this.decrypt(account.encryptedDetails).upiId,
    );
    const updated = await this.prisma.routeAccount.updateMany({
      where: {
        id,
        revision,
        state: 'NAME_MATCH_REQUIRED',
        verificationVersion: account.verificationVersion,
      },
      data: {
        activationStatus: product.activation,
        verificationStatus: product.verification,
      },
    });
    if (!updated.count)
      throw new ConflictException(
        'This linked account changed. Refresh and try again.',
      );
    return this.mine(account.ownerId);
  }

  async confirmName(id: string, revision: number, adminId: string) {
    const account = await this.prisma.routeAccount.findUnique({
      where: { id },
    });
    if (!account) throw new NotFoundException('Linked account not found.');
    if (
      account.revision !== revision ||
      account.state !== 'NAME_MATCH_REQUIRED'
    ) {
      throw new ConflictException(
        'This linked account changed. Refresh and try again.',
      );
    }
    if (
      account.activationStatus !== 'activated' ||
      account.verificationStatus !== 'verified'
    ) {
      throw new ConflictException(
        'Razorpay has not confirmed account activation and VPA verification.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.routeAccount.updateMany({
        where: {
          id,
          revision,
          state: 'NAME_MATCH_REQUIRED',
          activationStatus: 'activated',
          verificationStatus: 'verified',
          verificationVersion: account.verificationVersion,
        },
        data: { state: 'ACTIVE', matchedAt: new Date(), matchedById: adminId },
      });
      if (updated.count !== 1)
        throw new ConflictException(
          'This linked account changed. Refresh and try again.',
        );
      await tx.notification.create({
        data: {
          userId: account.ownerId,
          title: 'Linked account verified',
          body: 'Your linked account passed review. Automatic payouts are not yet enabled.',
          href: '/barber/payment-method',
        },
      });
    });
    return { ok: true };
  }
}
