# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

## Google sign-in and Android release builds

Google sign-in requires an Android OAuth client in Google Cloud with the app
package `com.barberapp1.app` and the SHA-1 fingerprint of the certificate that
signed the installed APK. The release APK built on this machine on 9 November
2026 has SHA-1 `44:D2:32:1B:49:02:41:FD:E4:88:CC:7B:E2:AC:C5:8C:0E:83:82:5B`.
Verify the fingerprint again if the signing key or distribution method changes.
Debug, Play Store, and other signing keys require their own Android OAuth
clients. A `DEVELOPER_ERROR` means the Google Cloud configuration must be
checked; rebuilding the app alone does not configure Google Cloud.

Set `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` to the **web** OAuth client ID before
building the app. The backend must accept the same ID through
`GOOGLE_WEB_CLIENT_ID` or `GOOGLE_CLIENT_IDS`. Apply the
`20261225100000_google_password_setup` database migration and deploy the backend
before distributing the updated app. The new role-specific Google login creates
an account for a verified new identity, and asks existing users to choose their
saved role. Customers and barbers can complete account details on their home
screens; barbers can also enter shop details there. Setup progress includes
account details and, for barbers, the shop checklist. The sign-in email is
displayed read-only and existing passwords are never prefilled. Existing accounts
are assumed to have a password because older Google accounts did not record
whether one was set. The older Google endpoints remain available for older app
versions.
See the [Google sign-in troubleshooting guide](https://react-native-google-signin.github.io/docs/troubleshooting).

## Expo updates and Android releases

The production EAS build profile creates an Android App Bundle and uses the
`production` update channel. The `preview` profile builds an APK on a separate
channel. Existing installations made before Expo Updates was enabled must be
replaced with a new build before they can receive updates.

```powershell
eas build --platform android --profile production
```

Upload the resulting AAB to the intended Google Play testing track. Verify the
upload key and that the version code is greater than all previous Play uploads.
The EAS production profile manages the version code remotely.

To publish a JavaScript or asset change to compatible production builds, first
configure the same `EXPO_PUBLIC_*` values used by the build in the EAS
`production` environment, then run:

```powershell
eas update --channel production --environment production --message "Describe the update"
```

Changes are not published automatically when files change. Builds check for
updates on launch; a downloaded update normally appears on the next launch.
Native code, dependencies, permissions, and native configuration changes require
a new build. This project uses the app version as its runtime version: bump
`expo.version` whenever native compatibility changes, and publish updates only
to builds with a matching runtime version.

The generated `android` directory is ignored by Git and EAS uploads. Local
Gradle builds use its own native update settings and production channel; when
changing the app version, also synchronize its `versionName`, `versionCode`, and
`expo_runtime_version`, or regenerate the native project while preserving its
release signing setup.

QR scanning requires Android camera permission. Keep the image-picker
`cameraPermission` enabled: setting it to `false` blocks camera access for the
entire app. If an existing local Android project has a `tools:node="remove"`
entry for camera permission, update or regenerate its manifest before building.
This permission change requires a new native build, not just an EAS update.

## Booking push notifications

Booking requests use high-priority, audible notifications when the barber's
app is backgrounded or closed. The phone controls the banner, sound and
delivery; this is not a full-screen phone call or continuous ringtone. A request
can expire after 60 seconds. Users can use Settings > Enable notifications to
grant permission or open device settings. Do not rely on push as guaranteed
delivery.

New Android builds include a roughly 31-second booking alert sound, although
devices may shorten or interrupt notification audio. The new
channel is registered when the app is opened after updating; older builds keep
their previous notification sound. Existing quiet, blocked or custom-sound
booking channels are preserved. Users control notification volume, channel settings and
silent or Do Not Disturb modes. Apply the `booking_alert_channel` database
migration and deploy the backend before distributing the new build. Because the
sound is bundled natively, release a new app build rather than an OTA update.

Android push requires Firebase Cloud Messaging before building:

1. In Firebase Console, create or select a project and add an Android app with
   package `com.barberapp1.app`. Download its `google-services.json` into the
   project root.
2. The app config points to `google-services.json` in the project root. Ensure
   this file is available to EAS Build.
3. Configure an FCM v1 service-account key in Expo's Android production
   credentials using `eas credentials` or the Expo dashboard. Keep the
   service-account private key out of Git and chat. It is not the same file as
   `google-services.json`.
4. Deploy the backend and build a new Android app bundle. Test on a real phone:
   allow notifications, leave the barber signed in, put the app in the
   background or close it, then create a booking from another account. Verify
   the sound, notification tap and booking screen. Check device notification
   settings, network, Firebase and Expo credentials if it does not arrive.

Expo accepts a push ticket before it attempts provider delivery; a ticket alone
does not prove a phone received it. Existing backend logs report immediate send
errors. iOS also requires APNs credentials and separate device testing.
See the [Expo FCM setup guide](https://docs.expo.dev/push-notifications/fcm-credentials/).

## Android UPI checkout

New bookings, including walk-ins, require a total of at least ₹50. Bookings
below ₹100 are paid in full online when online payment is enabled; bookings
of ₹100 or more require a 50% advance.

The Android Razorpay checkout displays UPI only and hides the UPI Collect flow.
Razorpay handles the UPI app selection and redirect. Test the checkout with
supported UPI apps on a real device and confirm UPI is enabled for the Razorpay
account. Checkout display configuration is not server-side payment enforcement.

The completion-tracking migration records completion times for future payout
eligibility and marks already-completed bookings for manual review. It does not
enable payouts or create Razorpay linked accounts.

Shop owners can submit a UPI ID and account-holder name under Profile > Payment
method. New submissions use the manual review flow and show shop and owner
details from their profile; they do not create a Razorpay linked account.
Existing linked-account submissions continue in the Route flow.
Administrators review submissions in the Payments section of the web
dashboard or the Android admin payment reviews screen. Changing the details
requires another review; rejected submissions include the admin's reason.
The backend sends a one-time reminder to each barber without payment details and
in-app notifications for submissions and reviews. Push delivery requires an
available device token and notification permission.
Barbers must update their app to see and use the new payment method option.

An approval records an internal admin decision only: it does not verify the UPI
ID, create a Razorpay linked account, or enable automatic payouts. Apply the
backend Prisma migrations before deploying the updated backend and app.

New customer and barber accounts must accept their role-specific onboarding
terms on first reaching home. Consent is stored server-side with the role,
version, displayed terms, privacy policy URL, and acceptance time. Existing
accounts are exempt. Apply the legal consent migration before deploying the
backend and app; update the version whenever the onboarding terms change. Prior
consents remain recorded and are not requested again solely due to a version
change.

The cancellation policy applies only to bookings made through a client that
displays and accepts it; older bookings and clients retain the previous policy.
Apply the cancellation migration and deploy the backend before the app update.
Refunds and shop penalty shares are manual: reconcile payment/refund history
and shop details before sending money, then record each payment in the admin
web cancellation settlements panel. This panel does not transfer funds. Payment
captured after an unpaid customer cancellation is queued for a full refund.

After manual UPI approval, administrators can assign or change a shop QR from
the payment review page. Replaced shop QR codes remain valid. Apply the
multiple-shop-QR migration before deploying this feature.
On the web admin's Shop QR codes page, an unclaimed code can also be assigned
to an existing shop by searching for it and confirming. The owner's payment
method must be approved; previously linked QR codes remain valid.

Mobile sessions renew while the app is used and expire after 365 days of
inactivity. Signing out revokes the device session when the server is reachable;
password changes revoke renewable sessions. Deploy the auth-sessions migration
and backend before releasing the updated app. Existing valid sessions are
upgraded when the updated app opens online; expired sessions require sign-in.
Older app versions continue to use their existing access-token expiry.

The web admin's Shop payment history lists captured online payments by shop,
excluding walk-ins. The barber share is the original advance, not an outstanding
payout; reconcile cancellations, refunds and prior transfers separately. Payment
confirmation time is recorded by the app from this deployment onward and is
not a bank settlement date. Apply the payment confirmation time migration before
deploying the backend; earlier payment confirmation times remain unavailable.
For eligible completed bookings, the green Settle button records a payment the
administrator has already sent manually; it does not transfer money. Check
refunds, earlier payments and the recipient before paying. Settled bookings are
grey; reserved Route transfers and incomplete records require review. Manual
recording is disabled while `ROUTE_TRANSFERS_ENABLED=true`.
The Overview report still counts walk-ins as bookings, but excludes their prices
from booking value and estimated online fees. Those estimates are not receipts.
Barbers can open Payment history from Profile to see their own shops' online
bookings and settlement updates. Ordinary amounts are original advances, not
necessarily current balances. Recorded cancellation shares are shown separately;
unresolved records and uncertain transfers require review. Deploy the backend
before releasing the updated app.

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **app-example** directory and create a blank **app** directory where you can start developing.

### Other setup steps

- To set up ESLint for linting, run `npx expo lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- If you'd like to set up unit testing, follow our guide on ["Unit Testing with Jest"](https://docs.expo.dev/develop/unit-testing/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
