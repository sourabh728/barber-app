const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { PrismaService } = require('../src/prisma/prisma.service');
const { LegalConsentService } = require('../src/auth/legal-consent.service');

async function main() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
  let prisma;
  try {
    await db.exec(`
      CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'BARBER', 'ADMIN');
      CREATE TABLE "User" (id TEXT PRIMARY KEY, role "UserRole" NOT NULL);
      INSERT INTO "User" VALUES ('existing', 'CUSTOMER');
    `);
    await db.exec(readFileSync(join(process.cwd(), 'prisma', 'migrations', '20261217100000_onboarding_legal_consent', 'migration.sql'), 'utf8'));
    await db.exec(`
      INSERT INTO "User" (id, role) VALUES ('customer', 'CUSTOMER'), ('barber', 'BARBER'), ('admin', 'ADMIN'), ('prior', 'CUSTOMER');
    `);
    await server.start();
    process.env.DATABASE_URL = `postgresql://test:test@${server.getServerConn()}/test`;
    prisma = new PrismaService();
    const service = new LegalConsentService(prisma);
    await prisma.legalConsent.create({ data: {
      userId: 'prior', role: 'CUSTOMER', version: 'prior-version', termsSnapshot: [], privacyUrl: 'https://example.com'
    } });

    assert.deepEqual(await service.status('existing'), { required: false });
    assert.deepEqual(await service.status('admin'), { required: false });
    assert.deepEqual(await service.status('prior'), { required: false });
    const customer = await service.status('customer');
    const barber = await service.status('barber');
    assert.equal(customer.required, true);
    assert.equal(barber.required, true);
    assert.equal(customer.document.role, 'CUSTOMER');
    assert.equal(barber.document.role, 'BARBER');
    assert.notDeepEqual(customer.document.terms, barber.document.terms);
    await assert.rejects(() => service.accept('customer', 'outdated'), /changed/);
    assert.equal((await service.status('customer')).required, true);
    await service.accept('customer', customer.document.version);
    await service.accept('customer', customer.document.version);
    assert.equal((await service.status('customer')).required, false);
    assert.equal((await service.status('barber')).required, true);
    const saved = await prisma.legalConsent.findMany({ where: { userId: 'customer' } });
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].termsSnapshot, customer.document.terms);
    assert.equal(saved[0].privacyUrl, customer.document.privacyUrl);
    assert.equal(saved[0].role, 'CUSTOMER');
    assert.ok(saved[0].acceptedAt instanceof Date);
    await db.exec(`DELETE FROM "User" WHERE id = 'customer'`);
    assert.equal(await prisma.legalConsent.count({ where: { userId: 'customer' } }), 0);
  } finally {
    if (prisma) await prisma.$disconnect();
    await server.stop().catch(() => {});
    await db.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
