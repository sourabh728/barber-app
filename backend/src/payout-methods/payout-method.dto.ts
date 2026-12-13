import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class SubmitPayoutMethodDto {
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  accountName!: string;

  @Transform(trim)
  @IsString()
  @MaxLength(120)
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9._-]*@[a-zA-Z][a-zA-Z0-9.-]+$/, {
    message: 'Enter a valid UPI ID',
  })
  upiId!: string;
}

export class ReviewPayoutMethodDto {
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  revision!: number;

  @ValidateIf((dto: ReviewPayoutMethodDto) => dto.decision === 'REJECTED')
  @Transform(trim)
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason?: string;
}
