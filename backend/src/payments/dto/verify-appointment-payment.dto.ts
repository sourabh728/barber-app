import { IsString, Matches } from 'class-validator';

export class VerifyAppointmentPaymentDto {
  @IsString()
  @Matches(/^order_[A-Za-z0-9]+$/)
  razorpay_order_id!: string;

  @IsString()
  @Matches(/^pay_[A-Za-z0-9]+$/)
  razorpay_payment_id!: string;

  @IsString()
  @Matches(/^[a-fA-F0-9]{64}$/)
  razorpay_signature!: string;
}
