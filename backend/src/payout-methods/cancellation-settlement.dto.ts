import { IsIn, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CancellationSettlementDto {
  @IsIn(['refund', 'barber'])
  kind!: 'refund' | 'barber';

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reference!: string;
}
