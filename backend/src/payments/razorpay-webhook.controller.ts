import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import { Request } from 'express';

import { PaymentsService } from './payments.service';

@Controller('webhooks/razorpay')
export class RazorpayWebhookController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post()
  @HttpCode(200)
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Body() body: unknown,
  ) {
    await this.paymentsService.handleCapturedWebhook(
      request.rawBody,
      signature,
      body,
    );
    return { ok: true };
  }
}
