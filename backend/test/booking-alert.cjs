const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { PGlite } = require('@electric-sql/pglite');

async function checkChannels(legacy, current, expectedChannel, expectedCapability) {
  const source = fs.readFileSync(path.join(process.cwd(), '..', 'src', 'services', 'push-notifications.ts'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const channels = new Map();
  if (legacy) channels.set('booking-requests', legacy);
  if (current) channels.set('booking-requests-alert-v2', current);
  const sent = [];
  const notifications = {
    AndroidImportance: { NONE: 0, HIGH: 4, MAX: 5 },
    AndroidNotificationVisibility: { PUBLIC: 1 },
    setNotificationHandler() {},
    async getNotificationChannelAsync(id) { return channels.get(id) || null; },
    async setNotificationChannelAsync(id, value) { if (!channels.has(id)) channels.set(id, value); },
    async getPermissionsAsync() { return { status: 'granted' }; },
    async getExpoPushTokenAsync() { return { data: 'ExpoPushToken[test]' }; },
  };
  const modules = {
    'expo-constants': { __esModule: true, default: { expoConfig: { extra: { eas: { projectId: 'project' } } } } },
    'expo-notifications': notifications,
    'react-native': { Platform: { OS: 'android' } },
    '@/services/notifications-api': { registerPushToken: async (...args) => sent.push(args) },
  };
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: (name) => {
    if (!(name in modules)) throw new Error(`Unexpected module ${name}`);
    return modules[name];
  } });
  const result = await exports.registerBarberPushNotifications();
  assert.equal(result, expectedChannel === 'blocked' ? 'channel-blocked' : 'registered');
  assert.equal(sent[0][1], expectedCapability);
  assert.equal(channels.has('booking-requests-alert-v2'), expectedCapability);
  if (expectedChannel === 'new') assert.equal(channels.get('booking-requests-alert-v2').sound, 'booking_alert.wav');
}

async function main() {
  const sound = fs.readFileSync(path.join(process.cwd(), '..', 'assets', 'sounds', 'booking_alert.wav'));
  assert.equal(sound.toString('ascii', 0, 4), 'RIFF');
  assert.equal(sound.toString('ascii', 36, 40), 'data');
  assert.equal(sound.readUInt32LE(40), sound.length - 44);
  assert(sound.readUInt32LE(40) / sound.readUInt32LE(28) >= 30);
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE "User" (id TEXT PRIMARY KEY); INSERT INTO "User" VALUES ('existing')`);
    await db.exec(fs.readFileSync(path.join(process.cwd(), 'prisma', 'migrations', '20261224100000_booking_alert_channel', 'migration.sql'), 'utf8'));
    const result = await db.query(`SELECT "bookingAlertChannel" FROM "User" WHERE id = 'existing'`);
    assert.equal(result.rows[0].bookingAlertChannel, false);
  } finally {
    await db.close();
  }
  await checkChannels(null, null, 'new', true);
  await checkChannels({ importance: 5, sound: 'default' }, null, 'new', true);
  await checkChannels({ importance: 0, sound: 'default' }, null, 'blocked', false);
  await checkChannels({ importance: 2, sound: null }, null, 'legacy', false);
  await checkChannels({ importance: 5, sound: 'custom' }, null, 'legacy', false);
  await checkChannels(null, { importance: 0, sound: 'custom' }, 'blocked', true);
  console.log('Booking alert channel compatibility checks passed.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
