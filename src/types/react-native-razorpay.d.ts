declare module "react-native-razorpay" {
  type CheckoutOptions = {
    key: string;
    amount: string;
    currency: string;
    name: string;
    description: string;
    order_id: string;
    prefill?: {
      name?: string;
      email?: string;
      contact?: string;
    };
    theme?: {
      color?: string;
    };
    config?: {
      display: {
        blocks: Record<
          string,
          { name: string; instruments: { method: string }[] }
        >;
        hide?: { method: string; flows: string[] }[];
        sequence: string[];
        preferences: { show_default_blocks: boolean };
      };
    };
  };

  type PaymentSuccess = {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  };

  type PaymentError = {
    code?: string | number;
    description?: string;
  };

  export default class RazorpayCheckout {
    static open(options: CheckoutOptions): Promise<PaymentSuccess>;
  }
}
