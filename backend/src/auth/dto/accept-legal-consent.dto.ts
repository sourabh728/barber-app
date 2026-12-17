import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class AcceptLegalConsentDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  version!: string;
}
