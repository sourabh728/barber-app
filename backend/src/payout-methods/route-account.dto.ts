import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  Equals,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const BUSINESS_TYPES = [
  'individual',
  'proprietorship',
  'partnership',
  'llp',
  'private_limited',
  'public_limited',
  'trust',
  'society',
  'ngo',
  'other',
  'not_yet_registered',
  'educational_institutes',
] as const;

export class SubmitRouteAccountDto {
  @Transform(trim)
  @IsString()
  @MinLength(4)
  @MaxLength(200)
  legalBusinessName!: string;

  @IsIn(BUSINESS_TYPES)
  businessType!: (typeof BUSINESS_TYPES)[number];

  @Transform(trim)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @Transform(trim)
  @Matches(/^\+?[0-9]{8,15}$/)
  phone!: string;

  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  beneficiaryName!: string;

  @Transform(trim)
  @MaxLength(120)
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-zA-Z][a-zA-Z0-9.-]+$/)
  upiId!: string;

  @ValidateIf(
    (dto: SubmitRouteAccountDto) =>
      !['individual', 'not_yet_registered'].includes(dto.businessType) ||
      !!dto.pan,
  )
  @Transform(trim)
  @Matches(/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/)
  pan?: string;

  @IsOptional()
  @Transform(trim)
  @Matches(/^[0-9]{2}[A-Za-z]{5}[0-9]{4}[A-Za-z][A-Za-z0-9]{3}$/)
  gst?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(21)
  @MaxLength(21)
  cin?: string;

  @Equals(true)
  tncAccepted!: true;
}

export class RouteAccountRevisionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;
}

export class RejectRouteAccountDto extends RouteAccountRevisionDto {
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason!: string;
}

export class MatchRouteAccountDto extends RouteAccountRevisionDto {
  @Equals(true)
  nameMatched!: true;
}

export class ManualSettlementDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  ownerId!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(250)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(100, { each: true })
  bookingIds!: string[];

  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(250)
  @ArrayUnique()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(100, { each: true })
  paymentIds!: string[];

  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  amountPaise!: number;

  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reference!: string;
}
