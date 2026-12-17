import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class CancelAppointmentDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  expectedPenaltyPercent?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  expectedAdvancePaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  expectedFeesPaise?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRefundPaise?: number;
}
