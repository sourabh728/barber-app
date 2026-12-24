import { IsUUID } from 'class-validator';

export class AssignShopQrCodeDto {
  @IsUUID()
  shopId!: string;
}
