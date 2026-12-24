<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Account deletion

Customers and barbers can delete their own account in Settings. Administrators
can delete customer and barber accounts in either admin dashboard. Each action
requires confirmation. Deletion permanently removes the account and its
bookings (including active bookings); deleting a barber also removes owned
shops and all of their bookings. Linked onboarding QR codes become unclaimed.
Existing access tokens for deleted accounts are rejected.

## Hostinger deployment

Create a separate Node.js app for the API (not the Expo app at the repo root):

- Root directory: `backend`, framework: NestJS, Node.js 22
- Build script: `build` (generates the Prisma client and compiles Nest)
- Output directory: `dist`, entry file: `src/main.js`
- Environment variables: the same ones listed in `render.yaml` (including `DATABASE_URL` and the Razorpay keys)
- Run `npx prisma migrate deploy` against the database for new migrations; Hostinger only starts the entry file, so it is not run automatically.

## Razorpay booking advances

Set `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in the API environment. Start
with Razorpay Test Mode credentials; keep the secret on the server and never
put it in the mobile app. The Android app creates an order through the API and
the API verifies Razorpay's checkout signature and confirms capture before
marking the advance paid. The barber receives an in-app notification and, when
available, a push notification. The reported percentage is the paid service
advance, excluding platform and gateway fees.

New bookings and new or edited shop services have a minimum price of ₹30.
Existing services priced below ₹30 remain available, but a new booking that
includes them must total at least ₹30. When online payment is required, bookings
below ₹100 are paid in full online; applicable fees are additional.

Configure Razorpay automatic capture. Set `RAZORPAY_WEBHOOK_SECRET` in the API
environment to a strong secret, and configure a Razorpay webhook at
`https://trimshim.com/webhooks/razorpay` with the same secret and the
`payment.captured` event. Use separate secrets for test and live environments.
The webhook handles successful payments even if the customer closes the app;
the booking screen also checks capture while it is open. Never publish or share
the webhook secret.

The existing payment settings determine the advance amount. A paid booking
cancelled later is not refunded automatically; the shop/admin must process the
refund in Razorpay.

## Booking approval deadline

Customer requests expire 60 seconds after creation if the barber has not
accepted, declined or suggested a new time. The backend cancels each expired
request independently, including older pending requests after deployment.
Deploy the backend and apply migrations before releasing the updated app.
Approval expiry requires a running backend; after an outage the sweep resumes
when the backend restarts, while late barber actions remain blocked.
Before applying the approval deadline migration, verify existing appointment
creation timestamps were stored in UTC and that the migration's PostgreSQL
session uses UTC. The migration refuses a non-UTC session and makes new
appointment creation timestamps UTC regardless of session timezone.

## Appointment reminders

Apply the `20261226100000_appointment_reminders` migration before deploying
the backend. While it is running, the backend checks confirmed appointments
every 30 seconds and creates an in-app reminder and attempts a push for the
customer and shop owner up to 15 minutes before the start time in India time.
Appointments confirmed or rescheduled inside that window trigger a reminder
immediately, with the regular check as a recovery path.
Failed pushes are retried while the appointment is still upcoming; delivery
depends on device permission, a registered token, and Expo. A continuously
running backend is needed for timely reminders; if it sleeps or is offline,
reminders can be delayed or missed.

## Razorpay Route linked accounts and transfers

Apply the Prisma migrations before deploying. Set
`ROUTE_ONBOARDING_ENCRYPTION_KEY` to a persistent, randomly generated 32-byte
key encoded as base64. Keep it secret and backed up; losing or changing it
without migrating the encrypted data makes existing submissions unreadable.
For example, generate a key locally with
`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

### Recording manual barber settlements

When Route is unavailable, keep `ROUTE_TRANSFERS_ENABLED=false`. The admin
website lists the recorded paid advances for completed bookings by shop owner;
it does not send money. The list shows submitted UPI details and review status
where available; verify the destination before paying. Check capture/refund status, prior
settlements and any Route-held transfers, pay the barber separately, and record
the exact batch with a payment reference. New bookings arriving afterward
remain pending. Recording uses the same per-booking ledger as Route to prevent
later automatic transfers for recorded shares. Do not run automatic transfers
on any server while settling manually. Historical or incomplete bookings are
excluded and must be reconciled separately; they are not assumed unpaid.
Only the latest 100 recorded manual batches are shown. Partial payments within
a displayed batch cannot be recorded. The platform fee remains in the primary
account and is not included in the barber amount.

### Linked-account setup

Barbers submit their legal business and UPI details under Profile > Payment
method. In the admin website, review the submission, create its Razorpay
linked account, and compare the bank-returned holder name in Razorpay against
the beneficiary records before confirming the match. The admin also submits
and verifies their own linked account there. Submissions are encrypted at rest.
Razorpay VPA linked-account creation requires live credentials and Route VPA
settlements enabled; it cannot be tested with test-mode keys. Confirm all
applicable Route service terms, business requirements and verification details
with Razorpay and provide those terms to beneficiaries before they accept.

Automatic and manual Route transfers are disabled unless
`ROUTE_TRANSFERS_ENABLED=true` and `ROUTE_PAYOUTS_START_AT` is set to an ISO
timestamp with a timezone (for example `2026-12-15T00:00:00Z`). Set the start
time to the intended rollout time; bookings completed before it are excluded
and require manual reconciliation. Configure Direct Transfers with Razorpay
and maintain enough primary-account balance for transfers and actual fees.
Only one admin linked account may be active at a time.

At and after 6 pm IST, the always-on backend processes captured, completed
bookings completed by the most recent 6 pm cutoff. Each shop owner's unpaid
service advances must total at least ₹500; the admin's platform fees have no
₹500 threshold. A completed scheduled run is not repeated for the same cutoff;
an interrupted run may be reclaimed after two hours. A manual run in the admin website bypasses the barber minimum
but still requires completed bookings. Each recipient gets an aggregated
direct transfer; the gateway-fee allowance remains in the primary account.
Admin fee shares below ₹1 per booking are excluded for manual reconciliation.
Amounts exceeding the ₹1 lakh VPA transfer limit are held for manual review.
Razorpay may apply additional limits, charges, and settlement schedules.

The transfer ledger reserves each booking share once. A missing linked account
is held and can be retried from the admin website after activation. Any
uncertain, failed, or changed transfer is held for manual reconciliation and
must not be retried without checking Razorpay. A transfer left in
`DISPATCHING` after an outage is also uncertain; reconcile it in Razorpay,
not by submitting it again. Payment refunds and transfer reversals remain
manual; check both the ledger and Razorpay before processing them.

In addition to `payment.captured`, configure the Razorpay webhook to send
`transfer.processed`, `transfer.failed`,
`account.activated`, `account.under_review`, `account.needs_clarification`,
`account.updated`, `product.route.activated`, `product.route.under_review`,
and `product.route.needs_clarification`. A linked-account change requires an
admin to refresh the product status and repeat the name check before further
automatic transfers. Test the complete workflow with Razorpay before enabling
live transfers.

## Project setup

```bash
$ npm install
```

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test

# e2e tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
