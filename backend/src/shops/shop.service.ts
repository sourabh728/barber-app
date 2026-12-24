import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException,
} from '@nestjs/common';
import {
    AppointmentPaymentStatus,
    AppointmentStatus,
    StaffStatus,
    UserRole,
} from '../../generated/prisma/enums';
import { Prisma } from '../../generated/prisma/client';

import {
    uniqueLocationNames,
    withNormalizedLocation,
} from '../common/location';
import {
    publicUploadPath,
    tryDeleteUpload,
} from '../common/upload';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { parseShopQrValue } from '../verification/qr-tokens';
import {
    BUSINESS_TIMEZONE,
    formatDateKeyInTimeZone,
    pointsToNumber,
    roundPoints,
} from '../verification/scoring';
import { VerificationService } from '../verification/verification.service';
import { APPROVAL_EXPIRED_REASON } from './approval-expiry.service';
import { AppointmentReminderService } from './appointment-reminder.service';
import {
  catalogMatchesServiceSelection,
  DEFAULT_SHOP_SERVICES,
} from './default-shop-services';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { CreateCustomerAppointmentDto } from './dto/create-customer-appointment.dto';
import {
  CreateShopServiceDto,
  MIN_SERVICE_PRICE_INR,
} from './dto/create-shop-service.dto';
import { CreateShopStaffDto } from './dto/create-shop-staff.dto';
import { CreateShopDto } from './dto/create-shop.dto';
import {
    AppointmentTabValue,
} from './dto/list-appointments.query.dto';
import { ListShopsQueryDto } from './dto/list-shops.query.dto';
import { UpdateAppointmentDto } from './dto/update-appointment.dto';
import { UpdateShopScheduleDto } from './dto/update-shop-schedule.dto';
import { UpdateShopServiceDto } from './dto/update-shop-service.dto';
import { UpdateShopStaffDto } from './dto/update-shop-staff.dto';
import { UpdateShopDto } from './dto/update-shop.dto';

function appointmentStatusLabel(status: AppointmentStatus): string {
  switch (status) {
    case AppointmentStatus.PENDING:
      return 'pending approval';
    case AppointmentStatus.CONFIRMED:
      return 'approved';
    case AppointmentStatus.IN_PROGRESS:
      return 'in progress';
    case AppointmentStatus.COMPLETED:
      return 'completed';
    case AppointmentStatus.CANCELLED:
      return 'cancelled';
    case AppointmentStatus.REJECTED:
      return 'rejected';
  }
}

function toDateOnlyUtc(isoDate: string): Date {
  // Parse YYYY-MM-DD as UTC midnight so @db.Date stays stable across TZ.
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new BadRequestException(`Invalid date: ${isoDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return new Date(Date.UTC(year, month - 1, day));
}

function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

type StaffRecord = {
  id: string;
  shopId: string;
  name: string;
  title: string;
  phone: string;
  status: StaffStatus;
  leaveReturnDate: Date | null;
  awayUntil: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function formatAwayUntil(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hour = String(date.getUTCHours()).padStart(2, '0');
  const minute = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

function parseAwayUntil(value: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)/.exec(
    value,
  );
  if (!match) {
    throw new BadRequestException(
      'awayUntil must be YYYY-MM-DDTHH:mm (or ISO datetime)',
    );
  }
  return new Date(
    Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      0,
      0,
    ),
  );
}

function formatHhmmUtc(date: Date): string {
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(
    date.getUTCMinutes(),
  ).padStart(2, '0')}`;
}

function slotInstantUtc(dateKey: string, hhmm: string): Date {
  const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm);
  if (!timeMatch) {
    throw new BadRequestException('Invalid time');
  }
  const day = toDateOnlyUtc(dateKey);
  return new Date(
    Date.UTC(
      day.getUTCFullYear(),
      day.getUTCMonth(),
      day.getUTCDate(),
      Number(timeMatch[1]),
      Number(timeMatch[2]),
      0,
      0,
    ),
  );
}

function serializeStaff(staff: StaffRecord) {
  return {
    id: staff.id,
    shopId: staff.shopId,
    name: staff.name,
    title: staff.title,
    phone: staff.phone,
    status: staff.status,
    leaveReturnDate: staff.leaveReturnDate
      ? formatDateOnly(staff.leaveReturnDate)
      : null,
    awayUntil: staff.awayUntil ? formatAwayUntil(staff.awayUntil) : null,
    createdAt: staff.createdAt,
    updatedAt: staff.updatedAt,
  };
}

type ServiceRecord = {
  id: string;
  shopId: string;
  name: string;
  priceInr: number;
  durationMin: number;
  active: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
};

type BookingCatalogService = {
  id: string;
  name: string;
  priceInr: number;
};

function serializeService(service: ServiceRecord) {
  return {
    id: service.id,
    shopId: service.shopId,
    name: service.name,
    priceInr: service.priceInr,
    durationMin: service.durationMin,
    active: service.active,
    sortOrder: service.sortOrder,
    createdAt: service.createdAt,
    updatedAt: service.updatedAt,
  };
}

function resolveStaffPresence(
  status: StaffStatus,
  leaveReturnDate: string | undefined | null,
  awayUntil: string | undefined | null,
): { leaveReturnDate: Date | null; awayUntil: Date | null } {
  if (status === StaffStatus.ON_LEAVE) {
    if (!leaveReturnDate) {
      throw new BadRequestException(
        'leaveReturnDate is required when status is ON_LEAVE',
      );
    }
    return {
      leaveReturnDate: toDateOnlyUtc(leaveReturnDate),
      awayUntil: null,
    };
  }

  if (status === StaffStatus.AWAY) {
    if (!awayUntil) {
      throw new BadRequestException(
        'awayUntil is required when status is AWAY',
      );
    }
    const parsed = parseAwayUntil(awayUntil);
    if (parsed.getTime() <= Date.now()) {
      throw new BadRequestException('awayUntil must be in the future');
    }
    return { leaveReturnDate: null, awayUntil: parsed };
  }

  return { leaveReturnDate: null, awayUntil: null };
}

/**
 * Synthetic busy window for a staff member who is AWAY until `awayUntil`
 * on the booking calendar day `dateKey` (wall-clock UTC components).
 */
function awayOccupiedInterval(
  awayUntil: Date,
  dateKey: string,
  openTime: string,
  closeTime: string,
): { startTime: string; endTime: string } | null {
  const dayStart = toDateOnlyUtc(dateKey);
  const dayEnd = new Date(dayStart);
  dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);

  if (awayUntil.getTime() <= dayStart.getTime()) {
    return null;
  }

  if (awayUntil.getTime() >= dayEnd.getTime()) {
    return { startTime: openTime, endTime: closeTime };
  }

  const untilHhmm = formatHhmmUtc(awayUntil);
  if (untilHhmm <= openTime) {
    return null;
  }

  return {
    startTime: openTime,
    endTime: untilHhmm < closeTime ? untilHhmm : closeTime,
  };
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const TAB_STATUSES: Record<AppointmentTabValue, AppointmentStatus[]> = {
  upcoming: [
    AppointmentStatus.PENDING,
    AppointmentStatus.CONFIRMED,
    AppointmentStatus.IN_PROGRESS,
  ],
  past: [AppointmentStatus.COMPLETED],
  cancelled: [AppointmentStatus.CANCELLED, AppointmentStatus.REJECTED],
};

type AppointmentRecord = {
  id: string;
  shopId: string;
  customerName: string;
  customerPhone: string | null;
  serviceName: string;
  staffId: string | null;
  priceInr: number;
  status: AppointmentStatus;
  paymentStatus: AppointmentPaymentStatus;
  date: Date;
  startTime: string;
  endTime: string;
  isWalkIn: boolean;
  proposedDate?: Date | null;
  proposedStartTime?: string | null;
  proposedEndTime?: string | null;
  cancelReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
  staff: { id: string; name: string } | null;
};

function serializeAppointment(appointment: AppointmentRecord) {
  return {
    id: appointment.id,
    shopId: appointment.shopId,
    customerName: appointment.customerName,
    customerPhone: appointment.customerPhone,
    serviceName: appointment.serviceName,
    staffId: appointment.staffId,
    staffName: appointment.staff?.name ?? null,
    priceInr: appointment.priceInr,
    status: appointment.status,
    paymentStatus: appointment.paymentStatus,
    date: formatDateOnly(appointment.date),
    startTime: appointment.startTime,
    endTime: appointment.endTime,
    isWalkIn: appointment.isWalkIn,
    proposedDate: appointment.proposedDate
      ? formatDateOnly(appointment.proposedDate)
      : null,
    proposedStartTime: appointment.proposedStartTime ?? null,
    proposedEndTime: appointment.proposedEndTime ?? null,
    cancelReason: appointment.cancelReason ?? null,
    createdAt: appointment.createdAt,
    updatedAt: appointment.updatedAt,
  };
}

function assertTimeOrder(startTime: string, endTime: string) {
  if (!TIME_RE.test(startTime) || !TIME_RE.test(endTime)) {
    throw new BadRequestException('startTime and endTime must be HH:mm');
  }

  const toMinutes = (time: string) => {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
  };

  if (toMinutes(startTime) >= toMinutes(endTime)) {
    throw new BadRequestException('startTime must be before endTime');
  }
}

function todayUtcDateOnly(): string {
  return new Date().toISOString().slice(0, 10);
}

function assertScheduleOrder(dto: UpdateShopScheduleDto) {
  const toMinutes = (time: string) => {
    const [h, m] = time.split(':').map(Number);
    return h * 60 + m;
  };

  const open = toMinutes(dto.openTime);
  const close = toMinutes(dto.closeTime);
  const lunchStart = toMinutes(dto.lunchStart);
  const lunchEnd = toMinutes(dto.lunchEnd);

  if (open >= close) {
    throw new BadRequestException('Opening time must be before closing time');
  }

  if (lunchStart >= lunchEnd) {
    throw new BadRequestException('Lunch start must be before lunch end');
  }

  if (lunchStart < open || lunchEnd > close) {
    throw new BadRequestException(
      'Lunch break must fall within opening and closing times',
    );
  }
}

type PublicShopRecord = {
  id: string;
  name: string;
  description: string | null;
  phone: string | null;
  email: string | null;
  address: string;
  city: string;
  state: string;
  pincode: string;
  photoUrl: string | null;
  openTime: string;
  closeTime: string;
  servicesServed?: number;
};

function serializePublicShop(shop: PublicShopRecord) {
  return {
    id: shop.id,
    name: shop.name,
    description: shop.description,
    phone: shop.phone,
    email: shop.email,
    address: shop.address,
    city: shop.city,
    state: shop.state,
    pincode: shop.pincode,
    photoUrl: shop.photoUrl,
    openTime: shop.openTime,
    closeTime: shop.closeTime,
    servicesServed: shop.servicesServed ?? 0,
  };
}

/** Home-screen "all slots booked" check uses the shortest bookable slot. */
const HOME_SLOT_MINUTES = 30;
/** Matches the booking screen: slots starting within 15 min are not offered. */
const SLOT_LEAD_MINUTES = 15;
/** A shop is suggested once the customer has booked it at least this often. */
const SUGGESTION_MIN_BOOKINGS = 2;
const SUGGESTION_LIMIT = 3;

type ShopListRecord = PublicShopRecord & {
  lunchStart: string;
  lunchEnd: string;
};

function hhmmToMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function minutesToHhmm(total: number): string {
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(
    total % 60,
  ).padStart(2, '0')}`;
}

function minutesNowInBusinessTz(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: BUSINESS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

@Injectable()
export class ShopService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly verificationService: VerificationService,
    private readonly appointmentReminders: AppointmentReminderService,
  ) {}

  async createShop(createShopDto: CreateShopDto, ownerId: string) {
    const { qrPayload, ...shopData } = createShopDto;
    const data = { ...withNormalizedLocation(shopData), ownerId };

    if (!qrPayload) {
      return this.prisma.shop.create({ data });
    }

    const parsed = parseShopQrValue(qrPayload);
    if (!parsed) {
      throw new BadRequestException('Invalid registration QR code.');
    }

    return this.prisma.$transaction(async (tx) => {
      const code = await tx.shopQrCode.findUnique({
        where: { token: parsed.token },
      });
      if (!code) {
        throw new BadRequestException('Invalid registration QR code.');
      }
      if (code.shopId) {
        throw new ConflictException(
          'This QR code is already linked to another shop.',
        );
      }
      const shop = await tx.shop.create({
        data: { ...data, qrToken: code.token },
      });
      const claimed = await tx.shopQrCode.updateMany({
        where: { id: code.id, shopId: null },
        data: { shopId: shop.id, claimedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          'This QR code is already linked to another shop.',
        );
      }
      return shop;
    });
  }

  /** Public catalog of shops for the customer home screen. */
  async listShops(query: ListShopsQueryDto = {}, userId?: string) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();
    const city = query.city?.trim();
    const state = query.state?.trim();

    const where = {
      ...(query.favoritesOnly
        ? { favoritedBy: { some: { userId: userId ?? '' } } }
        : {}),
      ...(city
        ? { city: { equals: city, mode: 'insensitive' as const } }
        : {}),
      ...(state
        ? { state: { equals: state, mode: 'insensitive' as const } }
        : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { address: { contains: search, mode: 'insensitive' as const } },
              { city: { contains: search, mode: 'insensitive' as const } },
              { state: { contains: search, mode: 'insensitive' as const } },
              { pincode: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };

    const [shops, cityRows, stateRows] = await Promise.all([
      this.prisma.shop.findMany({
        where,
        orderBy: { name: 'asc' },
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
          photoUrl: true,
          openTime: true,
          closeTime: true,
          lunchStart: true,
          lunchEnd: true,
        },
      }),
      this.prisma.shop.findMany({
        distinct: ['city'],
        orderBy: { city: 'asc' },
        select: { city: true },
      }),
      this.prisma.shop.findMany({
        distinct: ['state'],
        orderBy: { state: 'asc' },
        select: { state: true },
      }),
    ]);

    const completedCounts =
      shops.length === 0
        ? []
        : await this.prisma.appointment.groupBy({
            by: ['shopId'],
            where: {
              shopId: { in: shops.map((shop) => shop.id) },
              status: AppointmentStatus.COMPLETED,
            },
            _count: { _all: true },
          });

    const countByShopId = new Map(
      completedCounts.map((row) => [row.shopId, row._count._all]),
    );

    const ranked = shops
      .map((shop) => ({
        ...shop,
        servicesServed: countByShopId.get(shop.id) ?? 0,
      }))
      .sort((a, b) => {
        if (b.servicesServed !== a.servicesServed) {
          return b.servicesServed - a.servicesServed;
        }
        return a.name.localeCompare(b.name);
      });

    const total = ranked.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const pageItems = ranked.slice((page - 1) * limit, page * limit);

    return {
      items: await this.decorateShops(pageItems, userId),
      page,
      limit,
      total,
      totalPages,
      cities: uniqueLocationNames(cityRows.map((row) => row.city)),
      states: uniqueLocationNames(stateRows.map((row) => row.state)),
    };
  }

  /**
   * Adds per-customer `isFavorite` and today's `allSlotsBooked` to shops.
   */
  private async decorateShops(shops: ShopListRecord[], userId?: string) {
    if (shops.length === 0) {
      return [];
    }

    const [favoriteIds, fullyBookedIds] = await Promise.all([
      this.favoriteShopIds(
        shops.map((shop) => shop.id),
        userId,
      ),
      this.shopIdsFullyBookedToday(shops),
    ]);

    return shops.map((shop) => ({
      ...serializePublicShop(shop),
      isFavorite: favoriteIds.has(shop.id),
      allSlotsBooked: fullyBookedIds.has(shop.id),
    }));
  }

  private async favoriteShopIds(shopIds: string[], userId?: string) {
    if (!userId || shopIds.length === 0) {
      return new Set<string>();
    }
    const rows = await this.prisma.favoriteShop.findMany({
      where: { userId, shopId: { in: shopIds } },
      select: { shopId: true },
    });
    return new Set(rows.map((row) => row.shopId));
  }

  /**
   * Shops that still have bookable slots left today, all of which are full
   * (every active barber is booked). Closed / holiday / no-barber shops are
   * not reported as fully booked.
   */
  private async shopIdsFullyBookedToday(
    shops: ShopListRecord[],
    now: Date = new Date(),
  ) {
    const fullyBooked = new Set<string>();
    if (shops.length === 0) {
      return fullyBooked;
    }

    const shopIds = shops.map((shop) => shop.id);
    const todayKey = formatDateKeyInTimeZone(now, BUSINESS_TIMEZONE);
    const today = toDateOnlyUtc(todayKey);
    const nowMinutes = minutesNowInBusinessTz(now);

    const [staffRows, appointments, holidays] = await Promise.all([
      this.prisma.shopStaff.findMany({
        where: {
          shopId: { in: shopIds },
          status: { in: [StaffStatus.ACTIVE, StaffStatus.AWAY] },
        },
        select: { shopId: true, status: true, awayUntil: true },
      }),
      this.prisma.appointment.findMany({
        where: {
          shopId: { in: shopIds },
          date: today,
          status: {
            notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.REJECTED],
          },
        },
        select: { shopId: true, startTime: true, endTime: true },
      }),
      this.prisma.shopHoliday.findMany({
        where: { shopId: { in: shopIds }, date: today },
        select: { shopId: true },
      }),
    ]);

    const holidayShopIds = new Set(holidays.map((row) => row.shopId));

    for (const shop of shops) {
      if (holidayShopIds.has(shop.id)) continue;

      const open = hhmmToMinutes(shop.openTime);
      const close = hhmmToMinutes(shop.closeTime);
      if (open === null || close === null) continue;
      const lunchStart = hhmmToMinutes(shop.lunchStart);
      const lunchEnd = hhmmToMinutes(shop.lunchEnd);

      const busy: Array<{ startTime: string; endTime: string }> = [];
      let activeStaffCount = 0;
      for (const member of staffRows) {
        if (member.shopId !== shop.id) continue;
        activeStaffCount += 1;
        if (
          member.status === StaffStatus.AWAY &&
          member.awayUntil &&
          member.awayUntil.getTime() > now.getTime()
        ) {
          const awayBlock = awayOccupiedInterval(
            member.awayUntil,
            todayKey,
            shop.openTime,
            shop.closeTime,
          );
          if (awayBlock) busy.push(awayBlock);
        }
      }
      if (activeStaffCount === 0) continue;

      for (const appointment of appointments) {
        if (appointment.shopId === shop.id) busy.push(appointment);
      }

      let remainingSlots = 0;
      let openSlots = 0;
      for (
        let start = open;
        start + HOME_SLOT_MINUTES <= close;
        start += HOME_SLOT_MINUTES
      ) {
        const end = start + HOME_SLOT_MINUTES;
        if (
          lunchStart !== null &&
          lunchEnd !== null &&
          start < lunchEnd &&
          end > lunchStart
        ) {
          continue;
        }
        if (start < nowMinutes + SLOT_LEAD_MINUTES) continue;

        remainingSlots += 1;
        const slotStart = minutesToHhmm(start);
        const slotEnd = minutesToHhmm(end);
        const overlapping = busy.filter(
          (other) => slotStart < other.endTime && other.startTime < slotEnd,
        ).length;
        if (overlapping < activeStaffCount) {
          openSlots += 1;
          break;
        }
      }

      if (remainingSlots > 0 && openSlots === 0) {
        fullyBooked.add(shop.id);
      }
    }

    return fullyBooked;
  }

  /**
   * Shops the customer books repeatedly ("book again" suggestions),
   * most frequent first, then most recent.
   */
  async listSuggestedShops(userId: string) {
    const grouped = await this.prisma.appointment.groupBy({
      by: ['shopId'],
      where: {
        customerId: userId,
        status: {
          notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.REJECTED],
        },
      },
      having: { shopId: { _count: { gte: SUGGESTION_MIN_BOOKINGS } } },
      _count: { _all: true },
      _max: { createdAt: true },
    });

    if (grouped.length === 0) {
      return { items: [] };
    }

    grouped.sort((a, b) => {
      if (b._count._all !== a._count._all) {
        return b._count._all - a._count._all;
      }
      return (
        (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0)
      );
    });
    const top = grouped.slice(0, SUGGESTION_LIMIT);
    const bookingCountByShop = new Map(
      top.map((row) => [row.shopId, row._count._all]),
    );

    const shops = await this.prisma.shop.findMany({
      where: { id: { in: top.map((row) => row.shopId) } },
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
        photoUrl: true,
        openTime: true,
        closeTime: true,
        lunchStart: true,
        lunchEnd: true,
      },
    });

    const ordered = top
      .map((row) => shops.find((shop) => shop.id === row.shopId))
      .filter((shop): shop is NonNullable<typeof shop> => Boolean(shop));
    const decorated = await this.decorateShops(ordered, userId);

    return {
      items: decorated.map((shop) => ({
        ...shop,
        bookingCount: bookingCountByShop.get(shop.id) ?? 0,
      })),
    };
  }

  async listFavoriteShops(userId: string) {
    const rows = await this.prisma.favoriteShop.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        shop: {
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
            photoUrl: true,
            openTime: true,
            closeTime: true,
            lunchStart: true,
            lunchEnd: true,
          },
        },
      },
    });

    return { items: await this.decorateShops(rows.map((row) => row.shop), userId) };
  }

  async addFavoriteShop(userId: string, shopId: string) {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true },
    });
    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    await this.prisma.favoriteShop.upsert({
      where: { userId_shopId: { userId, shopId } },
      create: { userId, shopId },
      update: {},
    });
    return { shopId, isFavorite: true as const };
  }

  async removeFavoriteShop(userId: string, shopId: string) {
    await this.prisma.favoriteShop.deleteMany({ where: { userId, shopId } });
    return { shopId, isFavorite: false as const };
  }

  /** Shop detail for the customer Book Appointment screen. */
  async getShopById(shopId: string, userId?: string) {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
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
        photoUrl: true,
        openTime: true,
        closeTime: true,
        lunchStart: true,
        lunchEnd: true,
        holidays: {
          orderBy: { date: 'asc' },
          select: { date: true },
        },
        staff: {
          where: {
            status: { in: [StaffStatus.ACTIVE, StaffStatus.AWAY] },
          },
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            title: true,
            status: true,
            awayUntil: true,
          },
        },
        services: {
          where: { active: true },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          select: {
            id: true,
            name: true,
            priceInr: true,
            durationMin: true,
          },
        },
      },
    });

    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    const { holidays, staff, services, lunchStart, lunchEnd, ...shopFields } =
      shop;

    const bookableStaff = await this.normalizeBookableStaff(staff);
    const favoriteIds = await this.favoriteShopIds([shopId], userId);

    return {
      ...serializePublicShop(shopFields),
      isFavorite: favoriteIds.has(shopId),
      lunchStart,
      lunchEnd,
      holidays: holidays.map((h) => formatDateOnly(h.date)),
      staff: bookableStaff.map((member) => ({
        id: member.id,
        name: member.name,
        title: member.title,
        status: member.status,
        awayUntil: member.awayUntil
          ? formatAwayUntil(member.awayUntil)
          : null,
      })),
      services: services.length ? services : DEFAULT_SHOP_SERVICES,
      // Reviews are not modeled yet — keep zeros until a Review table exists.
      ratingAverage: 0,
      reviewCount: 0,
      reviews: [] as Array<{
        id: string;
        rating: number;
        comment: string;
        customerName: string;
        createdAt: string;
      }>,
    };
  }

  /**
   * Clears expired AWAY rows (back time has passed) so they count as ACTIVE.
   */
  private async normalizeBookableStaff<
    T extends { id: string; status: StaffStatus; awayUntil: Date | null },
  >(staff: T[]): Promise<T[]> {
    const now = Date.now();
    const expiredIds = staff
      .filter(
        (member) =>
          member.status === StaffStatus.AWAY &&
          (!member.awayUntil || member.awayUntil.getTime() <= now),
      )
      .map((member) => member.id);

    if (expiredIds.length > 0) {
      await this.prisma.shopStaff.updateMany({
        where: { id: { in: expiredIds } },
        data: { status: StaffStatus.ACTIVE, awayUntil: null },
      });
    }

    return staff.map((member) => {
      if (expiredIds.includes(member.id)) {
        return {
          ...member,
          status: StaffStatus.ACTIVE,
          awayUntil: null,
        };
      }
      return member;
    });
  }

  /** Occupied intervals for booking UI (one barber or whole shop capacity). */
  async getStaffOccupiedSlots(
    shopId: string,
    dateKey: string,
    staffId?: string,
  ) {
    const shop = await this.prisma.shop.findUnique({
      where: { id: shopId },
      select: { id: true, openTime: true, closeTime: true },
    });

    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    const day = toDateOnlyUtc(dateKey);
    const anyStaff =
      !staffId || staffId === 'any' || staffId.trim().length === 0;

    if (!anyStaff) {
      await this.assertStaffBelongsToShop(shopId, staffId);

      const member = await this.prisma.shopStaff.findFirst({
        where: { id: staffId, shopId },
        select: {
          id: true,
          status: true,
          awayUntil: true,
        },
      });

      if (!member) {
        throw new BadRequestException(
          'Assigned staff was not found for this shop',
        );
      }

      const [normalized] = await this.normalizeBookableStaff([member]);

      const occupied = await this.prisma.appointment.findMany({
        where: {
          shopId,
          staffId,
          date: day,
          status: {
            notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.REJECTED],
          },
        },
        select: { startTime: true, endTime: true },
        orderBy: { startTime: 'asc' },
      });

      if (normalized.status === StaffStatus.ON_LEAVE) {
        return {
          occupied: [{ startTime: shop.openTime, endTime: shop.closeTime }],
          activeStaffCount: 1,
        };
      }

      if (normalized.status === StaffStatus.AWAY && normalized.awayUntil) {
        const awayBlock = awayOccupiedInterval(
          normalized.awayUntil,
          dateKey,
          shop.openTime,
          shop.closeTime,
        );
        if (awayBlock) {
          occupied.push(awayBlock);
          occupied.sort((a, b) => a.startTime.localeCompare(b.startTime));
        }
      }

      return { occupied, activeStaffCount: 1 };
    }

    const [staffRows, occupied] = await Promise.all([
      this.prisma.shopStaff.findMany({
        where: {
          shopId,
          status: { in: [StaffStatus.ACTIVE, StaffStatus.AWAY] },
        },
        select: { id: true, status: true, awayUntil: true },
      }),
      this.prisma.appointment.findMany({
        where: {
          shopId,
          date: day,
          status: {
            notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.REJECTED],
          },
        },
        select: { startTime: true, endTime: true },
        orderBy: { startTime: 'asc' },
      }),
    ]);

    const bookable = await this.normalizeBookableStaff(staffRows);
    const activeStaffCount = Math.max(1, bookable.length);

    for (const member of bookable) {
      if (member.status === StaffStatus.AWAY && member.awayUntil) {
        const awayBlock = awayOccupiedInterval(
          member.awayUntil,
          dateKey,
          shop.openTime,
          shop.closeTime,
        );
        if (awayBlock) {
          occupied.push(awayBlock);
        }
      }
    }

    occupied.sort((a, b) => a.startTime.localeCompare(b.startTime));

    return {
      occupied,
      activeStaffCount,
    };
  }

  /** Ensures at least one bookable barber is free for an "Any available" booking. */
  private async assertShopHasOpenCapacity(params: {
    shopId: string;
    date: Date;
    startTime: string;
    endTime: string;
    excludeAppointmentId?: string;
  }) {
    const dateKey = formatDateOnly(params.date);
    const shop = await this.prisma.shop.findUnique({
      where: { id: params.shopId },
      select: { openTime: true, closeTime: true },
    });

    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    const [staffRows, candidates] = await Promise.all([
      this.prisma.shopStaff.findMany({
        where: {
          shopId: params.shopId,
          status: { in: [StaffStatus.ACTIVE, StaffStatus.AWAY] },
        },
        select: { id: true, status: true, awayUntil: true },
      }),
      this.prisma.appointment.findMany({
        where: {
          shopId: params.shopId,
          date: params.date,
          status: {
            notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.REJECTED],
          },
          ...(params.excludeAppointmentId
            ? { id: { not: params.excludeAppointmentId } }
            : {}),
        },
        select: { startTime: true, endTime: true },
      }),
    ]);

    const bookable = await this.normalizeBookableStaff(staffRows);
    const activeStaffCount = bookable.length;

    if (activeStaffCount <= 0) {
      throw new BadRequestException('No barbers are available at this shop');
    }

    const occupied = [...candidates];
    for (const member of bookable) {
      if (member.status === StaffStatus.AWAY && member.awayUntil) {
        const awayBlock = awayOccupiedInterval(
          member.awayUntil,
          dateKey,
          shop.openTime,
          shop.closeTime,
        );
        if (awayBlock) {
          occupied.push(awayBlock);
        }
      }
    }

    const overlapping = occupied.filter(
      (other) =>
        params.startTime < other.endTime && other.startTime < params.endTime,
    ).length;

    if (overlapping >= activeStaffCount) {
      throw new ConflictException(
        'All barbers are booked for this time. Try another slot.',
      );
    }
  }

  /** Approved (or in-progress) booking for this customer overlapping the slot. */
  private async findCustomerOverlappingApproved(params: {
    customerId: string;
    date: Date;
    startTime: string;
    endTime: string;
  }) {
    const candidates = await this.prisma.appointment.findMany({
      where: {
        customerId: params.customerId,
        date: params.date,
        status: {
          in: [AppointmentStatus.CONFIRMED, AppointmentStatus.IN_PROGRESS],
        },
      },
      select: {
        id: true,
        staffId: true,
        startTime: true,
        endTime: true,
        staff: { select: { name: true } },
      },
    });

    return (
      candidates.find(
        (other) =>
          params.startTime < other.endTime && other.startTime < params.endTime,
      ) ?? null
    );
  }

  /**
   * Customer booking caps:
   * - At most one PENDING request at a time (wait for accept/reject/cancel).
   * - At most two active bookings total (PENDING + CONFIRMED + IN_PROGRESS).
   */
  private async assertCustomerCanCreateBooking(customerId: string) {
    const activeStatuses: AppointmentStatus[] = [
      AppointmentStatus.PENDING,
      AppointmentStatus.CONFIRMED,
      AppointmentStatus.IN_PROGRESS,
    ];

    const [pendingCount, activeCount] = await Promise.all([
      this.prisma.appointment.count({
        where: {
          customerId,
          status: AppointmentStatus.PENDING,
        },
      }),
      this.prisma.appointment.count({
        where: {
          customerId,
          status: { in: activeStatuses },
        },
      }),
    ]);

    if (pendingCount > 0) {
      throw new BadRequestException(
        'You already have a pending booking request. Wait for the shop to respond, or cancel it in History, before booking again.',
      );
    }

    if (activeCount >= 2) {
      throw new BadRequestException(
        'You can have at most 2 active bookings. Cancel or complete one in History before booking again.',
      );
    }
  }

  /** Blocks booking a specific barber while they are ON_LEAVE or still AWAY. */
  private async assertStaffBookableAtSlot(params: {
    shopId: string;
    staffId: string;
    date: Date;
    startTime: string;
  }) {
    const member = await this.prisma.shopStaff.findFirst({
      where: { id: params.staffId, shopId: params.shopId },
      select: { id: true, status: true, awayUntil: true },
    });

    if (!member) {
      throw new BadRequestException(
        'Selected barber is not available for this shop',
      );
    }

    const [normalized] = await this.normalizeBookableStaff([member]);

    if (normalized.status === StaffStatus.ON_LEAVE) {
      throw new BadRequestException(
        'Selected barber is on leave for this time',
      );
    }

    if (normalized.status === StaffStatus.AWAY && normalized.awayUntil) {
      const dateKey = formatDateOnly(params.date);
      const slotStart = slotInstantUtc(dateKey, params.startTime);
      if (slotStart.getTime() < normalized.awayUntil.getTime()) {
        throw new BadRequestException(
          `Selected barber is away until ${formatAwayUntil(normalized.awayUntil).replace('T', ' ')}`,
        );
      }
    }
  }

  async getMyPaymentHistory(ownerId: string, page: number) {
    if (!Number.isSafeInteger(page) || page < 0 || page > 100000) {
      throw new BadRequestException('Invalid payment history page.');
    }
    const pageSize = 50;
    const bookings = await this.prisma.appointment.findMany({
      where: {
        shop: { ownerId },
        paymentStatus: AppointmentPaymentStatus.PAID,
        isWalkIn: false,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: page * pageSize,
      take: pageSize + 1,
      select: {
        id: true,
        customerName: true,
        serviceName: true,
        paymentAdvancePaise: true,
        status: true,
        createdAt: true,
        date: true,
        startTime: true,
        endTime: true,
      },
    });
    const rows = bookings.slice(0, pageSize);
    const ids = rows.map((row) => row.id);
    const [transfers, cancellations] = await Promise.all([
      this.prisma.routeTransferItem.findMany({
        where: { appointmentId: { in: ids }, kind: 'BARBER' },
        select: { appointmentId: true, transfer: { select: { status: true } } },
      }),
      this.prisma.cancellationSettlement.findMany({
        where: { appointmentId: { in: ids }, ownerId },
        select: { appointmentId: true, barberPaise: true, barberRecordedAt: true },
      }),
    ]);
    const statuses = new Map(
      transfers.map((item) => [item.appointmentId, item.transfer.status]),
    );
    const cancelled = new Map(
      cancellations.map((item) => [item.appointmentId, item]),
    );
    return {
      page,
      hasMore: bookings.length > pageSize,
      bookings: rows.map((row) => {
        const transfer = statuses.get(row.id);
        const cancellation = cancelled.get(row.id);
        const { paymentAdvancePaise, ...details } = row;
        const needsCancellationReview =
          row.status === AppointmentStatus.CANCELLED ||
          row.status === AppointmentStatus.REJECTED;
        if (needsCancellationReview) {
          return {
            ...details,
            amountPaise: transfer ? null : cancellation?.barberPaise ?? null,
            settlementStatus: transfer || !cancellation
              ? 'REVIEW'
              : cancellation.barberPaise === 0
                ? 'NOT_DUE'
                : cancellation.barberRecordedAt
                  ? 'SETTLED'
                  : 'UNSETTLED',
          };
        }
        const settlementStatus =
          transfer === 'MANUAL_SETTLED'
            ? 'SETTLED'
            : transfer === 'PROCESSED'
              ? 'ROUTE_PROCESSED'
              : transfer
                ? 'REVIEW'
                : 'UNSETTLED';
        return { ...details, amountPaise: paymentAdvancePaise, settlementStatus };
      }),
    };
  }

  private async findOwnerShop(ownerId: string) {
    const shop = await this.prisma.shop.findFirst({
      where: { ownerId },
      orderBy: { createdAt: 'asc' },
    });

    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    return shop;
  }

  async getMySchedule(ownerId: string) {
    const shop = await this.findOwnerShop(ownerId);
    const holidays = await this.prisma.shopHoliday.findMany({
      where: { shopId: shop.id },
      orderBy: { date: 'asc' },
      select: { date: true },
    });

    return {
      shopId: shop.id,
      openTime: shop.openTime,
      closeTime: shop.closeTime,
      lunchStart: shop.lunchStart,
      lunchEnd: shop.lunchEnd,
      holidays: holidays.map((h) => formatDateOnly(h.date)),
    };
  }

  async updateMySchedule(ownerId: string, dto: UpdateShopScheduleDto) {
    assertScheduleOrder(dto);

    const shop = await this.findOwnerShop(ownerId);
    const holidayDates = dto.holidays.map(toDateOnlyUtc);

    await this.prisma.$transaction(async (tx) => {
      await tx.shop.update({
        where: { id: shop.id },
        data: {
          openTime: dto.openTime,
          closeTime: dto.closeTime,
          lunchStart: dto.lunchStart,
          lunchEnd: dto.lunchEnd,
        },
      });

      await tx.shopHoliday.deleteMany({
        where: { shopId: shop.id },
      });

      if (holidayDates.length > 0) {
        await tx.shopHoliday.createMany({
          data: holidayDates.map((date) => ({
            shopId: shop.id,
            date,
          })),
        });
      }
    });

    return this.getMySchedule(ownerId);
  }

  async updateMyShop(ownerId: string, updateShopDto: UpdateShopDto) {
    const shop = await this.findOwnerShop(ownerId);

    return this.prisma.shop.update({
      where: { id: shop.id },
      data: withNormalizedLocation(updateShopDto),
    });
  }

  async updateMyShopPhoto(ownerId: string, filename: string) {
    const shop = await this.findOwnerShop(ownerId);
    const photoUrl = publicUploadPath('shops', filename);
    tryDeleteUpload(shop.photoUrl);

    return this.prisma.shop.update({
      where: { id: shop.id },
      data: { photoUrl },
    });
  }

  async updateShop(
    shopId: string,
    updateShopDto: UpdateShopDto,
    userId: string,
    userRole: UserRole,
  ) {
    const shop = await this.prisma.shop.findUnique({
      where: {
        id: shopId,
      },
    });

    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    if (userRole === UserRole.BARBER && shop.ownerId !== userId) {
      throw new ForbiddenException('You can only update your own shop');
    }

    return this.prisma.shop.update({
      where: {
        id: shopId,
      },
      data: withNormalizedLocation(updateShopDto),
    });
  }

  async listMyStaff(ownerId: string) {
    const shop = await this.findOwnerShop(ownerId);
    const staff = await this.prisma.shopStaff.findMany({
      where: { shopId: shop.id },
      orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
    });

    const normalized = await this.normalizeBookableStaff(staff);
    return normalized.map(serializeStaff);
  }

  async createMyStaff(ownerId: string, dto: CreateShopStaffDto) {
    const shop = await this.findOwnerShop(ownerId);
    const presence = resolveStaffPresence(
      dto.status,
      dto.leaveReturnDate,
      dto.awayUntil,
    );

    const staff = await this.prisma.shopStaff.create({
      data: {
        shopId: shop.id,
        name: dto.name.trim(),
        title: dto.title.trim(),
        phone: dto.phone.trim(),
        status: dto.status,
        leaveReturnDate: presence.leaveReturnDate,
        awayUntil: presence.awayUntil,
      },
    });

    return serializeStaff(staff);
  }

  async updateMyStaff(
    ownerId: string,
    staffId: string,
    dto: UpdateShopStaffDto,
  ) {
    const shop = await this.findOwnerShop(ownerId);
    const existing = await this.prisma.shopStaff.findFirst({
      where: { id: staffId, shopId: shop.id },
    });

    if (!existing) {
      throw new NotFoundException('Staff member not found');
    }

    const nextStatus = dto.status ?? existing.status;
    const leaveReturnDateProvided = Object.prototype.hasOwnProperty.call(
      dto,
      'leaveReturnDate',
    );
    const awayUntilProvided = Object.prototype.hasOwnProperty.call(
      dto,
      'awayUntil',
    );
    const leaveInput = leaveReturnDateProvided
      ? dto.leaveReturnDate
      : existing.leaveReturnDate
        ? formatDateOnly(existing.leaveReturnDate)
        : undefined;
    const awayInput = awayUntilProvided
      ? dto.awayUntil
      : existing.awayUntil
        ? formatAwayUntil(existing.awayUntil)
        : undefined;

    const presence = resolveStaffPresence(nextStatus, leaveInput, awayInput);

    const staff = await this.prisma.shopStaff.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone.trim() } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        leaveReturnDate: presence.leaveReturnDate,
        awayUntil: presence.awayUntil,
      },
    });

    return serializeStaff(staff);
  }

  async deleteMyStaff(ownerId: string, staffId: string) {
    const shop = await this.findOwnerShop(ownerId);
    const existing = await this.prisma.shopStaff.findFirst({
      where: { id: staffId, shopId: shop.id },
    });

    if (!existing) {
      throw new NotFoundException('Staff member not found');
    }

    await this.prisma.shopStaff.delete({
      where: { id: existing.id },
    });

    return { id: existing.id, deleted: true };
  }

  async listMyServices(ownerId: string) {
    const shop = await this.findOwnerShop(ownerId);
    const services = await this.prisma.shopService.findMany({
      where: { shopId: shop.id },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
    return services.map(serializeService);
  }

  async createMyService(ownerId: string, dto: CreateShopServiceDto) {
    const shop = await this.findOwnerShop(ownerId);
    const service = await this.prisma.shopService.create({
      data: {
        shopId: shop.id,
        name: dto.name.trim(),
        priceInr: dto.priceInr,
        durationMin: dto.durationMin ?? 30,
        active: dto.active ?? true,
        sortOrder: dto.sortOrder ?? 0,
      },
    });
    return serializeService(service);
  }

  async updateMyService(
    ownerId: string,
    serviceId: string,
    dto: UpdateShopServiceDto,
  ) {
    const shop = await this.findOwnerShop(ownerId);
    const existing = await this.prisma.shopService.findFirst({
      where: { id: serviceId, shopId: shop.id },
    });
    if (!existing) {
      throw new NotFoundException('Service not found');
    }

    if ((dto.priceInr ?? existing.priceInr) < MIN_SERVICE_PRICE_INR) {
      throw new BadRequestException(
        `Service price must be at least ₹${MIN_SERVICE_PRICE_INR}`,
      );
    }

    const service = await this.prisma.shopService.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.priceInr !== undefined ? { priceInr: dto.priceInr } : {}),
        ...(dto.durationMin !== undefined
          ? { durationMin: dto.durationMin }
          : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });
    return serializeService(service);
  }

  async deleteMyService(ownerId: string, serviceId: string) {
    const shop = await this.findOwnerShop(ownerId);
    const existing = await this.prisma.shopService.findFirst({
      where: { id: serviceId, shopId: shop.id },
    });
    if (!existing) {
      throw new NotFoundException('Service not found');
    }
    await this.prisma.shopService.delete({ where: { id: existing.id } });
    return { id: existing.id, deleted: true };
  }

  private async assertStaffBelongsToShop(
    shopId: string,
    staffId: string | null | undefined,
  ) {
    if (!staffId) {
      return null;
    }

    const staff = await this.prisma.shopStaff.findFirst({
      where: { id: staffId, shopId },
      select: { id: true },
    });

    if (!staff) {
      throw new BadRequestException('Assigned staff was not found for this shop');
    }

    return staff.id;
  }

  /**
   * Blocks overlapping bookings for one concrete barber (staffId).
   *
   * Occupying statuses: any non-CANCELLED / non-REJECTED appointment holds the
   * slot once requested for that barber — PENDING included so two customers
   * cannot both request the same staff time. Null staffId ("Any Available")
   * does not clash with other null-staff rows; conflict is checked only when a
   * specific staff is assigned.
   */
  private async assertNoStaffSlotClash(params: {
    shopId: string;
    staffId: string | null;
    date: Date;
    startTime: string;
    endTime: string;
    status: AppointmentStatus;
    excludeAppointmentId?: string;
  }) {
    if (!params.staffId) {
      return;
    }

    if (
      params.status === AppointmentStatus.CANCELLED ||
      params.status === AppointmentStatus.REJECTED
    ) {
      return;
    }

    const candidates = await this.prisma.appointment.findMany({
      where: {
        shopId: params.shopId,
        staffId: params.staffId,
        date: params.date,
        status: {
          notIn: [AppointmentStatus.CANCELLED, AppointmentStatus.REJECTED],
        },
        ...(params.excludeAppointmentId
          ? { id: { not: params.excludeAppointmentId } }
          : {}),
      },
      select: { startTime: true, endTime: true },
    });

    // HH:mm strings compare lexicographically; standard interval overlap:
    // startA < endB && startB < endA
    const hasClash = candidates.some(
      (other) =>
        params.startTime < other.endTime && other.startTime < params.endTime,
    );

    if (hasClash) {
      throw new ConflictException(
        'This time slot is already occupied for this barber.',
      );
    }
  }

  async listMyAppointments(
    ownerId: string,
    date?: string,
    tab: AppointmentTabValue = 'upcoming',
  ) {
    const shop = await this.findOwnerShop(ownerId);
    const dateKey = date ?? todayUtcDateOnly();
    const day = toDateOnlyUtc(dateKey);
    const statuses = TAB_STATUSES[tab];

    const appointments = await this.prisma.appointment.findMany({
      where: {
        shopId: shop.id,
        date: day,
        status: { in: statuses },
      },
      include: {
        staff: { select: { id: true, name: true } },
      },
      orderBy: [{ startTime: 'asc' }, { createdAt: 'asc' }],
    });

    return appointments.map(serializeAppointment);
  }

  /** All PENDING booking requests for the owner's shop (any date). */
  async listMyPendingAppointments(ownerId: string) {
    const shop = await this.prisma.shop.findFirst({
      where: { ownerId },
      orderBy: { createdAt: 'asc' },
    });
    if (!shop) return [];
    const appointments = await this.prisma.appointment.findMany({
      where: {
        shopId: shop.id,
        status: AppointmentStatus.PENDING,
        isWalkIn: false,
      },
      include: {
        staff: { select: { id: true, name: true } },
      },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }, { createdAt: 'asc' }],
    });

    return appointments.map(serializeAppointment);
  }

  /**
   * Aggregates appointment metrics for one calendar day.
   *
   * Definitions (single `serviceName` per appointment today):
   * - totalAppointments: rows that are not CANCELLED / REJECTED
   * - totalServicesCompleted: COMPLETED rows (1 service per appointment)
   * - totalCollectionInr: sum of `priceInr` on COMPLETED rows only
   * - byBarber: same metrics grouped by assigned staff; null staff → "Any Available"
   */
  async getMyStats(ownerId: string) {
    const shop = await this.findOwnerShop(ownerId);

    const [completedBookings, pointsAgg] = await Promise.all([
      this.prisma.appointment.count({
        where: {
          shopId: shop.id,
          status: AppointmentStatus.COMPLETED,
        },
      }),
      this.prisma.appointment.aggregate({
        where: {
          shopId: shop.id,
          bookingScore: { not: null },
        },
        _sum: { bookingScore: true },
        _count: { _all: true },
      }),
    ]);

    // Customer ratings/reviews are not modeled yet — keep placeholders at 0.
    return {
      shopId: shop.id,
      completedBookings,
      ratingAverage: 0,
      reviewCount: 0,
      /** Sum of booking scores (base + punctuality) for this shop. */
      totalPoints: roundPoints(pointsToNumber(pointsAgg._sum.bookingScore) ?? 0),
      scoredBookings: pointsAgg._count._all,
    };
  }

  /**
   * Onboarding checklist for shop owners.
   * Includes payment details reviewed by an administrator.
   */
  async getMySetupProgress(ownerId: string) {
    const shop = await this.findOwnerShop(ownerId);
    const [staffCount, serviceCount, holidayCount, payoutMethod, routeAccount] =
      await Promise.all([
        this.prisma.shopStaff.count({
          where: { shopId: shop.id, status: StaffStatus.ACTIVE },
        }),
        this.prisma.shopService.count({
          where: { shopId: shop.id, active: true },
        }),
        this.prisma.shopHoliday.count({ where: { shopId: shop.id } }),
        this.prisma.barberPayoutMethod.findUnique({
          where: { ownerId },
          select: { status: true },
        }),
        this.prisma.routeAccount.findUnique({
          where: { ownerId },
          select: { state: true },
        }),
      ]);

    const basicsComplete = Boolean(
      shop.name?.trim() &&
        shop.address?.trim() &&
        shop.city?.trim() &&
        shop.state?.trim() &&
        shop.pincode?.trim() &&
        shop.phone?.trim(),
    );

    const scheduleComplete = Boolean(
      shop.openTime &&
        shop.closeTime &&
        shop.lunchStart &&
        shop.lunchEnd &&
        (shop.photoUrl?.trim() || holidayCount > 0),
    );

    const items = [
      {
        key: 'basics',
        label: 'Shop basic details',
        hint: 'Name, address, city, state, pincode, phone',
        complete: basicsComplete,
        weight: 20,
        href: '/edit-profile',
      },
      {
        key: 'staff',
        label: 'Add staff',
        hint: 'At least one active barber',
        complete: staffCount > 0,
        weight: 20,
        href: '/barber/staff',
      },
      {
        key: 'services',
        label: 'Add services',
        hint: 'At least one service with price',
        complete: serviceCount > 0,
        weight: 20,
        href: '/barber/services',
      },
      {
        key: 'schedule',
        label: 'Schedule & holidays',
        hint: 'Hours set, plus shop photo or holidays',
        complete: scheduleComplete,
        weight: 20,
        href: '/barber/schedule',
      },
      {
        key: 'payout',
        label: 'Payment method',
        hint: 'Add UPI details and complete admin review',
        complete:
          payoutMethod?.status === 'APPROVED' ||
          routeAccount?.state === 'ACTIVE',
        weight: 20,
        href: '/barber/payment-method',
      },
    ] as const;

    const percent = items.reduce(
      (sum, item) => sum + (item.complete ? item.weight : 0),
      0,
    );

    return {
      shopId: shop.id,
      percent,
      items,
    };
  }

  async getMyDailyReport(ownerId: string, date?: string) {
    const shop = await this.findOwnerShop(ownerId);
    const dateKey = date ?? todayUtcDateOnly();
    const day = toDateOnlyUtc(dateKey);

    const appointments = await this.prisma.appointment.findMany({
      where: {
        shopId: shop.id,
        date: day,
      },
      include: {
        staff: { select: { id: true, name: true } },
      },
      orderBy: [{ startTime: 'asc' }, { createdAt: 'asc' }],
    });

    type BarberBucket = {
      staffId: string | null;
      staffName: string;
      appointments: number;
      servicesCompleted: number;
      revenueInr: number;
    };

    const byStaff = new Map<string, BarberBucket>();
    const unassignedKey = '__any_available__';

    let totalAppointments = 0;
    let totalServicesCompleted = 0;
    let totalCollectionInr = 0;

    for (const appointment of appointments) {
      const isCancelled =
        appointment.status === AppointmentStatus.CANCELLED ||
        appointment.status === AppointmentStatus.REJECTED;
      const isCompleted = appointment.status === AppointmentStatus.COMPLETED;

      if (!isCancelled) {
        totalAppointments += 1;
      }
      if (isCompleted) {
        totalServicesCompleted += 1;
        totalCollectionInr += appointment.priceInr;
      }

      // Skip cancelled/rejected from per-barber breakdown entirely.
      if (isCancelled) {
        continue;
      }

      const key = appointment.staffId ?? unassignedKey;
      let bucket = byStaff.get(key);
      if (!bucket) {
        bucket = {
          staffId: appointment.staffId,
          staffName: appointment.staff?.name ?? 'Any Available',
          appointments: 0,
          servicesCompleted: 0,
          revenueInr: 0,
        };
        byStaff.set(key, bucket);
      }

      bucket.appointments += 1;
      if (isCompleted) {
        bucket.servicesCompleted += 1;
        bucket.revenueInr += appointment.priceInr;
      }
    }

    const byBarber = Array.from(byStaff.values()).sort((a, b) => {
      if (b.revenueInr !== a.revenueInr) {
        return b.revenueInr - a.revenueInr;
      }
      return a.staffName.localeCompare(b.staffName);
    });

    return {
      date: dateKey,
      shopId: shop.id,
      shopName: shop.name,
      overview: {
        totalCollectionInr,
        totalAppointments,
        totalServicesCompleted,
      },
      byBarber,
    };
  }

  async createMyAppointment(ownerId: string, dto: CreateAppointmentDto) {
    const shop = await this.findOwnerShop(ownerId);
    assertTimeOrder(dto.startTime, dto.endTime);

    const staffId = await this.assertStaffBelongsToShop(
      shop.id,
      dto.staffId === undefined ? undefined : dto.staffId,
    );

    const isWalkIn = dto.isWalkIn ?? false;
    const status =
      dto.status ??
      (isWalkIn ? AppointmentStatus.CONFIRMED : AppointmentStatus.PENDING);
    const date = toDateOnlyUtc(dto.date);

    if (staffId) {
      await this.assertStaffBookableAtSlot({
        shopId: shop.id,
        staffId,
        date,
        startTime: dto.startTime,
      });
    }

    await this.assertNoStaffSlotClash({
      shopId: shop.id,
      staffId,
      date,
      startTime: dto.startTime,
      endTime: dto.endTime,
      status,
    });

    const appointment = await this.prisma.appointment.create({
      data: {
        shopId: shop.id,
        customerName:
          dto.customerName?.trim() ||
          (isWalkIn ? 'Walk-in Customer' : 'Customer'),
        customerPhone: dto.customerPhone?.trim() || null,
        serviceName: dto.serviceName.trim(),
        staffId,
        priceInr: dto.priceInr,
        status,
        date,
        startTime: dto.startTime,
        endTime: dto.endTime,
        isWalkIn,
      },
      include: {
        staff: { select: { id: true, name: true } },
      },
    });

    if (appointment.status === AppointmentStatus.CONFIRMED) {
      void this.appointmentReminders.remindAppointment(appointment.id);
    }
    return serializeAppointment(appointment);
  }

  /**
   * Customer self-service booking.
   * Always PENDING until the shop owner Accepts (CONFIRMED) or Rejects (REJECTED).
   */
  async createCustomerAppointment(
    shopId: string,
    customerUserId: string,
    dto: CreateCustomerAppointmentDto,
  ) {
    assertTimeOrder(dto.startTime, dto.endTime);

    const [shop, customer] = await Promise.all([
      this.prisma.shop.findUnique({
        where: { id: shopId },
        select: { id: true, name: true, ownerId: true },
      }),
      this.prisma.user.findUnique({
        where: { id: customerUserId },
        select: { id: true, name: true, phone: true, role: true },
      }),
    ]);

    if (!shop) {
      throw new NotFoundException('Shop not found');
    }

    if (!customer) {
      throw new NotFoundException('User not found');
    }

    if (customer.role === UserRole.ADMIN) {
      throw new ForbiddenException(
        'Platform admins cannot create booking requests.',
      );
    }

    const shopServices = await this.prisma.shopService.findMany({
      where: { shopId: shop.id, active: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, priceInr: true },
    });
    const availableServices: BookingCatalogService[] = shopServices.length
      ? shopServices
      : [...DEFAULT_SHOP_SERVICES];
    let canonicalServiceName = dto.serviceName.trim();
    let canonicalPriceInr = dto.priceInr;
    if (dto.serviceIds) {
      const servicesById = new Map<string, BookingCatalogService>(
        availableServices.map(
          (service): [string, BookingCatalogService] => [service.id, service],
        ),
      );
      const selectedServices = dto.serviceIds.map((serviceId) =>
        servicesById.get(serviceId),
      );
      if (selectedServices.some((service) => !service)) {
        throw new BadRequestException(
          'One or more selected services are no longer available. Refresh the shop and try again.',
        );
      }
      const validServices = selectedServices.filter(
        (service): service is NonNullable<typeof service> =>
          service !== undefined,
      );
      canonicalServiceName = validServices
        .map((service) => service.name)
        .join(' + ');
      canonicalPriceInr = validServices.reduce(
        (total, service) => total + service.priceInr,
        0,
      );
    } else if (
      !catalogMatchesServiceSelection(
        availableServices,
        canonicalServiceName,
        canonicalPriceInr,
      )
    ) {
      throw new BadRequestException(
        'The selected service or price has changed. Refresh the shop and try again.',
      );
    }

    if (canonicalServiceName !== dto.serviceName.trim() || canonicalPriceInr !== dto.priceInr) {
      throw new BadRequestException(
        'The selected service or price has changed. Refresh the shop and try again.',
      );
    }

    await this.assertCustomerCanCreateBooking(customer.id);

    const status = AppointmentStatus.PENDING;
    const date = toDateOnlyUtc(dto.date);
    const onBehalfOfName = dto.onBehalfOfName?.trim() || '';

    const overlappingApproved = await this.findCustomerOverlappingApproved({
      customerId: customer.id,
      date,
      startTime: dto.startTime,
      endTime: dto.endTime,
    });

    if (overlappingApproved && !onBehalfOfName) {
      const barberLabel =
        overlappingApproved.staff?.name?.trim() || 'another barber';
      throw new ConflictException(
        `SAME_TIME_APPROVED:${overlappingApproved.id}:${barberLabel}:${overlappingApproved.startTime}-${overlappingApproved.endTime}`,
      );
    }

    if (!overlappingApproved && onBehalfOfName) {
      throw new BadRequestException(
        'onBehalfOfName is only allowed when you already have an approved booking at the same time',
      );
    }

    const requestedStaffId = dto.staffId?.trim() || null;
    let staffId: string | null = null;

    if (requestedStaffId) {
      const staff = await this.prisma.shopStaff.findFirst({
        where: {
          id: requestedStaffId,
          shopId: shop.id,
          status: { in: [StaffStatus.ACTIVE, StaffStatus.AWAY] },
        },
        select: { id: true },
      });

      if (!staff) {
        throw new BadRequestException(
          'Selected barber is not available for this shop',
        );
      }
      staffId = staff.id;
    }

    if (
      overlappingApproved &&
      staffId &&
      overlappingApproved.staffId &&
      staffId === overlappingApproved.staffId
    ) {
      throw new BadRequestException(
        'That barber is already booked for you at this time. Choose a different barber or book for someone else with another barber.',
      );
    }

    if (staffId) {
      await this.assertStaffBookableAtSlot({
        shopId: shop.id,
        staffId,
        date,
        startTime: dto.startTime,
      });
      await this.assertNoStaffSlotClash({
        shopId: shop.id,
        staffId,
        date,
        startTime: dto.startTime,
        endTime: dto.endTime,
        status,
      });
    } else {
      await this.assertShopHasOpenCapacity({
        shopId: shop.id,
        date,
        startTime: dto.startTime,
        endTime: dto.endTime,
      });
    }

    const bookerName = customer.name.trim();
    const customerName = onBehalfOfName
      ? `${bookerName} (${onBehalfOfName})`
      : bookerName;

    const appointment = await this.prisma.appointment.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        customerName,
        customerPhone: customer.phone?.trim() || null,
        serviceName: canonicalServiceName,
        staffId,
        priceInr: canonicalPriceInr,
        cancellationPolicyVersion: dto.cancellationPolicyVersion ?? null,
        status,
        date,
        startTime: dto.startTime,
        endTime: dto.endTime,
        isWalkIn: false,
      },
      include: {
        staff: { select: { id: true, name: true } },
        shop: { select: { id: true, name: true } },
      },
    });

    await this.notificationsService.create({
      userId: shop.ownerId,
      title: 'New booking request',
      body: `${customerName} booked ${appointment.serviceName} at ${appointment.shop.name} on ${formatDateOnly(appointment.date)} (${appointment.startTime}).`,
      href: '/',
      appointmentId: appointment.id,
      push: true,
      channelId: 'booking-requests',
      ttl: Math.max(0, Math.floor((appointment.createdAt.getTime() + 60_000 - Date.now()) / 1000)),
      data: {
        type: 'NEW_BOOKING_REQUEST',
        appointmentId: appointment.id,
        href: '/',
      },
    });

    return {
      ...serializeAppointment(appointment),
      shopName: appointment.shop.name,
      customerId: customer.id,
      approvalRemainingMs: Math.max(
        0,
        Math.min(
          60_000,
          60_000 - (Date.now() - appointment.createdAt.getTime()),
        ),
      ),
    };
  }

  private async updateAppointmentIfCurrent(
    existing: { id: string; status: AppointmentStatus; updatedAt: Date },
    data: Prisma.AppointmentUpdateInput,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          status: AppointmentStatus;
          updatedAt: Date;
          cancelReason: string | null;
          cancellationPolicyVersion: string | null;
        }[]
      >`SELECT "status", "updatedAt", "cancelReason", "cancellationPolicyVersion"
        FROM "Appointment" WHERE id = ${existing.id} FOR UPDATE`;
      const row = rows[0];
      if (
        row?.status === AppointmentStatus.CANCELLED &&
        row.cancelReason === 'Cancelled by customer' &&
        row.cancellationPolicyVersion
      ) {
        throw new ConflictException(
          'This cancelled booking cannot be reopened or edited.',
        );
      }
      const deadline = await tx.$queryRaw<{ expired: boolean }[]>`
        SELECT ("status" = 'PENDING' AND "customerId" IS NOT NULL AND "isWalkIn" = false
           AND "proposedStartTime" IS NULL AND "createdAt" <=
             (clock_timestamp() AT TIME ZONE 'UTC') - interval '60 seconds') AS expired
        FROM "Appointment" WHERE id = ${existing.id}`;
      if (
        !row ||
        row.status !== existing.status ||
        row.updatedAt.getTime() !== existing.updatedAt.getTime() ||
        deadline[0]?.expired ||
        row.cancelReason === APPROVAL_EXPIRED_REASON
      ) {
        throw new ConflictException(
          'This request has expired or changed. Refresh the booking before taking action.',
        );
      }
      return tx.appointment.update({
        where: { id: existing.id },
        data,
        include: { staff: { select: { id: true, name: true } } },
      });
    });
  }

  async updateMyAppointment(
    ownerId: string,
    appointmentId: string,
    dto: UpdateAppointmentDto,
  ) {
    const shop = await this.findOwnerShop(ownerId);
    const existing = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, shopId: shop.id },
      include: {
        staff: { select: { id: true, name: true } },
        shop: { select: { id: true, name: true } },
      },
    });

    if (!existing) {
      throw new NotFoundException('Appointment not found');
    }

    if (
      existing.paymentStatus !== AppointmentPaymentStatus.NOT_REQUIRED &&
      dto.priceInr !== undefined &&
      dto.priceInr !== existing.priceInr
    ) {
      throw new ConflictException(
        'The booking price cannot change after online payment has started',
      );
    }

    if (dto.proposeSlot && existing.customerId) {
      if (
        existing.status !== AppointmentStatus.PENDING &&
        existing.status !== AppointmentStatus.CONFIRMED
      ) {
        throw new BadRequestException(
          'A new time can only be suggested for pending or confirmed bookings',
        );
      }
      if (!dto.startTime || !dto.endTime) {
        throw new BadRequestException('startTime and endTime are required');
      }
      assertTimeOrder(dto.startTime, dto.endTime);
      const proposedDate =
        dto.date !== undefined ? toDateOnlyUtc(dto.date) : existing.date;

      if (existing.staffId) {
        await this.assertStaffBookableAtSlot({
          shopId: shop.id,
          staffId: existing.staffId,
          date: proposedDate,
          startTime: dto.startTime,
        });
      }
      await this.assertNoStaffSlotClash({
        shopId: shop.id,
        staffId: existing.staffId,
        date: proposedDate,
        startTime: dto.startTime,
        endTime: dto.endTime,
        status: existing.status,
        excludeAppointmentId: existing.id,
      });

      const proposed = await this.updateAppointmentIfCurrent(
        existing,
        {
          proposedDate,
          proposedStartTime: dto.startTime,
          proposedEndTime: dto.endTime,
        },
      );

      await this.notificationsService.create({
        userId: existing.customerId,
        title: 'New time suggested',
        body: `${existing.shop.name} suggested ${dto.startTime}–${dto.endTime} on ${formatDateOnly(proposedDate)} for ${proposed.serviceName}. Tap to accept or decline.`,
        href: `/history/${proposed.id}`,
        appointmentId: proposed.id,
        push: true,
        channelId: 'booking-updates',
        data: {
          type: 'SLOT_SUGGESTED',
          appointmentId: proposed.id,
          href: `/history/${proposed.id}`,
        },
      });

      return serializeAppointment(proposed);
    }

    // A direct edit supersedes any pending suggestion.
    const clearProposal =
      existing.proposedStartTime !== null &&
      (dto.status !== undefined ||
        dto.startTime !== undefined ||
        dto.date !== undefined);

    const nextStart = dto.startTime ?? existing.startTime;
    const nextEnd = dto.endTime ?? existing.endTime;
    assertTimeOrder(nextStart, nextEnd);

    const staffIdProvided = Object.prototype.hasOwnProperty.call(dto, 'staffId');
    let nextStaffId = existing.staffId;
    if (staffIdProvided) {
      nextStaffId = await this.assertStaffBelongsToShop(
        shop.id,
        dto.staffId ?? null,
      );
    }

    const nextDate =
      dto.date !== undefined ? toDateOnlyUtc(dto.date) : existing.date;
    const nextStatus = dto.status ?? existing.status;
    const statusChanged =
      dto.status !== undefined && dto.status !== existing.status;
    const scheduleChanged =
      (dto.date !== undefined &&
        formatDateOnly(existing.date) !== formatDateOnly(nextDate)) ||
      (dto.startTime !== undefined && dto.startTime !== existing.startTime) ||
      (dto.endTime !== undefined && dto.endTime !== existing.endTime);

    if (
      nextStaffId &&
      nextStatus !== AppointmentStatus.CANCELLED &&
      nextStatus !== AppointmentStatus.REJECTED
    ) {
      await this.assertStaffBookableAtSlot({
        shopId: shop.id,
        staffId: nextStaffId,
        date: nextDate,
        startTime: nextStart,
      });
    }

    await this.assertNoStaffSlotClash({
      shopId: shop.id,
      staffId: nextStaffId,
      date: nextDate,
      startTime: nextStart,
      endTime: nextEnd,
      status: nextStatus,
      excludeAppointmentId: existing.id,
    });

    const appointment = await this.updateAppointmentIfCurrent(
      existing,
      {
        ...(dto.customerName !== undefined
          ? { customerName: dto.customerName.trim() }
          : {}),
        ...(dto.customerPhone !== undefined
          ? { customerPhone: dto.customerPhone.trim() || null }
          : {}),
        ...(dto.serviceName !== undefined
          ? { serviceName: dto.serviceName.trim() }
          : {}),
        ...(staffIdProvided ? { staffId: nextStaffId } : {}),
        ...(dto.priceInr !== undefined ? { priceInr: dto.priceInr } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.date !== undefined ? { date: toDateOnlyUtc(dto.date) } : {}),
        ...(dto.startTime !== undefined ? { startTime: dto.startTime } : {}),
        ...(dto.endTime !== undefined ? { endTime: dto.endTime } : {}),
        ...(dto.isWalkIn !== undefined ? { isWalkIn: dto.isWalkIn } : {}),
        ...(clearProposal
          ? {
              proposedDate: null,
              proposedStartTime: null,
              proposedEndTime: null,
            }
          : {}),
      },
    );

    if (appointment.status === AppointmentStatus.CONFIRMED && (statusChanged || scheduleChanged)) {
      void this.appointmentReminders.remindAppointment(appointment.id);
    }
    if (existing.customerId) {
      const changes: string[] = [];
      if (statusChanged) {
        changes.push(
          `is now ${appointmentStatusLabel(appointment.status)}`,
        );
      }
      if (scheduleChanged) {
        changes.push(
          `has a new time: ${appointment.startTime}–${appointment.endTime} on ${formatDateOnly(appointment.date)}`,
        );
      }
      if (staffIdProvided && existing.staffId !== appointment.staffId) {
        changes.push(
          `is now assigned to ${appointment.staff?.name ?? 'any available barber'}`,
        );
      }
      if (dto.priceInr !== undefined && dto.priceInr !== existing.priceInr) {
        changes.push(`price is now ₹${appointment.priceInr}`);
      }

      if (changes.length > 0) {
        const suggestedNewTime = scheduleChanged && !statusChanged;
        let title = 'Booking updated';
        let body = `Your booking at ${existing.shop.name} for ${appointment.serviceName} ${changes.join(' and ')}.${
          suggestedNewTime ? ' Open History to review.' : ''
        }`;

        if (statusChanged && appointment.status === AppointmentStatus.CONFIRMED) {
          title = 'Booking approved';
          body = `Your request for ${appointment.serviceName} at ${existing.shop.name} has been approved. Please pay the required advance with Razorpay to confirm your booking.`;
        } else if (statusChanged && appointment.status === AppointmentStatus.REJECTED) {
          title = 'Request declined';
          body = `Your request for ${appointment.serviceName} at ${existing.shop.name} was not accepted. Please raise a new request for another time or barber.`;
        } else if (
          statusChanged &&
          appointment.status === AppointmentStatus.CANCELLED &&
          appointment.paymentStatus === AppointmentPaymentStatus.PAID
        ) {
          body += ' The Razorpay advance needs manual refund processing by the shop.';
        } else if (suggestedNewTime) {
          title = 'New time suggested';
          body = `Your booking at ${existing.shop.name} for ${appointment.serviceName} ${changes.join(' and ')}. Open History to review.`;
        } else if (statusChanged) {
          title = `Booking ${appointmentStatusLabel(appointment.status)}`;
        }

        await this.notificationsService.create({
          userId: existing.customerId,
          title,
          body,
          href: '/history',
          appointmentId: appointment.id,
          push: true,
          channelId: 'booking-updates',
          data: {
            type: 'BOOKING_UPDATE',
            appointmentId: appointment.id,
            href: '/history',
          },
        });
      }
    }

    if (
      statusChanged &&
      appointment.status === AppointmentStatus.COMPLETED
    ) {
      await this.verificationService.scoreAppointmentIfEligible(appointment.id);
    }

    return serializeAppointment(appointment);
  }

  /** Customer accepts or declines a slot suggested by the barber. */
  async respondToSlotSuggestion(
    customerUserId: string,
    appointmentId: string,
    accept: boolean,
  ) {
    const existing = await this.prisma.appointment.findFirst({
      where: { id: appointmentId, customerId: customerUserId },
      include: {
        staff: { select: { id: true, name: true } },
        shop: { select: { id: true, name: true, ownerId: true } },
      },
    });

    if (!existing) {
      throw new NotFoundException('Appointment not found');
    }

    if (
      existing.status !== AppointmentStatus.PENDING &&
      existing.status !== AppointmentStatus.CONFIRMED
    ) {
      throw new ConflictException('This booking is no longer active.');
    }

    if (
      !existing.proposedStartTime ||
      !existing.proposedEndTime ||
      !existing.proposedDate
    ) {
      throw new BadRequestException('There is no suggested time to respond to');
    }

    let data: {
      date?: Date;
      startTime?: string;
      endTime?: string;
      status?: AppointmentStatus;
    };
    if (accept) {
      await this.assertNoStaffSlotClash({
        shopId: existing.shopId,
        staffId: existing.staffId,
        date: existing.proposedDate,
        startTime: existing.proposedStartTime,
        endTime: existing.proposedEndTime,
        status: AppointmentStatus.CONFIRMED,
        excludeAppointmentId: existing.id,
      });
      data = {
        date: existing.proposedDate,
        startTime: existing.proposedStartTime,
        endTime: existing.proposedEndTime,
        status: AppointmentStatus.CONFIRMED,
      };
    } else {
      data =
        existing.status === AppointmentStatus.PENDING
          ? { status: AppointmentStatus.CANCELLED }
          : {};
    }

    const appointment = await this.updateAppointmentIfCurrent(existing, {
      ...data,
      proposedDate: null,
      proposedStartTime: null,
      proposedEndTime: null,
    });

    if (accept) {
      void this.appointmentReminders.remindAppointment(appointment.id);
    }
    const when = `${existing.proposedStartTime}–${existing.proposedEndTime} on ${formatDateOnly(existing.proposedDate)}`;
    await this.notificationsService.create({
      userId: existing.shop.ownerId,
      title: accept ? 'Suggested time accepted' : 'Suggested time declined',
      body: accept
        ? `${appointment.customerName} accepted ${when} for ${appointment.serviceName}. The booking is confirmed.`
        : `${appointment.customerName} declined ${when} for ${appointment.serviceName}.${
            appointment.status === AppointmentStatus.CANCELLED
              ? ' The booking was cancelled.'
              : ''
          }`,
      href: '/barber/appointments',
      appointmentId: appointment.id,
      push: true,
      channelId: 'booking-requests',
      data: {
        type: accept ? 'SLOT_ACCEPTED' : 'SLOT_DECLINED',
        appointmentId: appointment.id,
        href: '/barber/appointments',
      },
    });

    return { ...serializeAppointment(appointment), shopName: existing.shop.name };
  }
}
