import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsDateString,
  IsInt,
  IsIn,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Min,
} from 'class-validator';

import { MIN_BOOKING_PRICE_INR } from './create-appointment.dto';
import { CANCELLATION_POLICY_VERSION } from '../../customers/cancellation-policy';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Customer self-service booking request. Always created as PENDING. */
export class CreateCustomerAppointmentDto {
  @IsOptional()
  @IsIn([CANCELLATION_POLICY_VERSION])
  cancellationPolicyVersion?: string;

  @IsString()
  @IsNotEmpty()
  serviceName!: string;

  @IsArray()
  @IsOptional()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsString({ each: true })
  serviceIds?: string[];

  /** Omit / null = Any available barber at the shop. */
  @IsOptional()
  @IsString()
  staffId?: string | null;

  @Type(() => Number)
  @IsInt()
  @Min(MIN_BOOKING_PRICE_INR, {
    message: `Booking total must be at least ₹${MIN_BOOKING_PRICE_INR}`,
  })
  priceInr!: number;

  /** ISO date string (YYYY-MM-DD). */
  @IsDateString({ strict: true })
  date!: string;

  /** 24h HH:mm */
  @IsString()
  @Matches(TIME_RE, { message: 'startTime must be HH:mm' })
  startTime!: string;

  /** 24h HH:mm */
  @IsString()
  @Matches(TIME_RE, { message: 'endTime must be HH:mm' })
  endTime!: string;

  @IsOptional()
  @IsString()
  notes?: string;

  /**
   * When the customer already has an approved booking at the same time,
   * they may book another chair for someone else. Stored as
   * `{accountHolder} ({guest})`.
   */
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  onBehalfOfName?: string;
}
