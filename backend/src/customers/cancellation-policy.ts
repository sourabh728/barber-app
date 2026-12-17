import { BadRequestException } from '@nestjs/common';
import { slotInstantInBusinessTz } from '../verification/scoring';

export const CANCELLATION_POLICY_VERSION = '2026-12-17';

export function calculateCancellation(
  date: Date,
  startTime: string,
  endTime: string,
  advancePaise: number,
  feesPaise: number,
  now: Date,
) {
  const start = slotInstantInBusinessTz(date, startTime).getTime();
  const end = slotInstantInBusinessTz(date, endTime).getTime();
  if (now.getTime() >= end) {
    throw new BadRequestException(
      'The booking slot has ended and cannot be cancelled.',
    );
  }
  const remaining = start - now.getTime();
  const penaltyPercent =
    remaining <= 0
      ? 50
      : remaining < 3_600_000
        ? 15
        : remaining < 7_200_000
          ? 10
          : remaining < 10_800_000
            ? 7
            : 5;
  const penaltyPaise = Math.round((advancePaise * penaltyPercent) / 100);
  const barberPaise = Math.floor(penaltyPaise / 2);
  return {
    penaltyPercent,
    advancePaise,
    feesPaise,
    refundPaise: advancePaise - penaltyPaise,
    barberPaise,
    platformPaise: penaltyPaise - barberPaise,
  };
}
