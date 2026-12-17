import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { UserRole } from '../../generated/prisma/enums';
import { PrismaService } from '../prisma/prisma.service';

const VERSION = '2026-12-17';
const PRIVACY_URL = 'https://sites.google.com/view/trimshimprivacy/home';
const CUSTOMER_TERMS = [
  {
    title: 'In-shop only',
    body: 'Trimshim is for booking appointments at a salon or barber shop, not home services.',
  },
  {
    title: 'UPI advance',
    body: 'When online payment is required, bookings below ₹100 are paid in full online; bookings of ₹100 or more require a 50% advance. Applicable fees are shown before payment and the remaining service amount is paid at the shop.',
  },
  {
    title: 'No-show and refunds',
    body: 'If you do not arrive on time, the advance is non-refundable. If the shop cancels, a refund or rescheduling is available. Refunds are processed manually within 5–7 working days to the original payment method.',
  },
  {
    title: 'Shop responsibility',
    body: 'The shop is responsible for service quality and hygiene. Fake bookings may result in account suspension.',
  },
  {
    title: 'Privacy and law',
    body: 'Your use is subject to our Privacy Policy and applicable Indian law.',
  },
];
const BARBER_TERMS = [
  {
    title: 'In-shop slots',
    body: 'Keep your shop availability, services and prices accurate and up to date.',
  },
  {
    title: 'Service and punctuality',
    body: 'Provide timely service and maintain hygiene and quality. Cancelling slots without reason may result in penalties or affect your account.',
  },
  {
    title: 'Payouts and rules',
    body: 'Follow the rules for UPI advances and settlements and use the app correctly.',
  },
  {
    title: 'Privacy and law',
    body: 'Your use is subject to our Privacy Policy and applicable Indian law.',
  },
];

@Injectable()
export class LegalConsentService {
  constructor(private readonly prisma: PrismaService) {}

  private async document(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, requiresTermsConsent: true },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (user.role === UserRole.ADMIN || !user.requiresTermsConsent) return null;
    return {
      role: user.role,
      version: VERSION,
      privacyUrl: PRIVACY_URL,
      terms: user.role === UserRole.BARBER ? BARBER_TERMS : CUSTOMER_TERMS,
    };
  }

  async status(userId: string) {
    const document = await this.document(userId);
    if (!document) return { required: false };
    const consent = await this.prisma.legalConsent.findUnique({
      where: {
        userId_role_version: {
          userId,
          role: document.role,
          version: document.version,
        },
      },
      select: { id: true },
    });
    return consent ? { required: false } : { required: true, document };
  }

  async accept(userId: string, version: string) {
    const document = await this.document(userId);
    if (!document || version !== document.version) {
      throw new BadRequestException(
        'Terms have changed. Refresh and review them before accepting.',
      );
    }
    await this.prisma.legalConsent.upsert({
      where: { userId_role_version: { userId, role: document.role, version } },
      create: {
        userId,
        role: document.role,
        version,
        termsSnapshot: document.terms,
        privacyUrl: document.privacyUrl,
      },
      update: {},
    });
    return { accepted: true };
  }
}
