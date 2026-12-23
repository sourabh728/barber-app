const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { JwtService } = require('@nestjs/jwt');
const { PrismaService } = require('../src/prisma/prisma.service');
const { AuthSessionService } = require('../src/auth/auth-session.service');
const { JwtStrategy } = require('../src/auth/jwt.strategy');

async function main() {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, port: 0, host: '127.0.0.1' });
  let prisma;
  try {
    await db.exec(`
      CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'BARBER', 'ADMIN');
      CREATE TABLE "User" (id TEXT PRIMARY KEY, email TEXT NOT NULL, role "UserRole" NOT NULL);
      INSERT INTO "User" VALUES ('user-1', 'user@example.test', 'CUSTOMER');
    `);
    await db.exec(readFileSync(join(process.cwd(), 'prisma', 'migrations', '20261223120000_auth_sessions', 'migration.sql'), 'utf8'));
    await server.start();
    process.env.DATABASE_URL = `postgresql://test:test@${server.getServerConn()}/test`;
    prisma = new PrismaService();
    const jwt = new JwtService({ secret: 'test-secret' });
    const service = new AuthSessionService(prisma, jwt);
    const strategy = new JwtStrategy({ getOrThrow: () => 'test-secret' }, prisma);
    const initial = await service.create('user-1');
    assert.match(initial.refreshToken, /^[a-f0-9]{64}$/);
    const claims = jwt.verify(initial.accessToken);
    assert.equal(claims.exp - claims.iat, 3600);
    const stored = await prisma.authSession.findUniqueOrThrow({ where: { id: claims.sid } });
    assert.notEqual(stored.tokenHash, initial.refreshToken);
    assert.ok(Math.abs(stored.expiresAt.getTime() - Date.now() - 365 * 86400_000) < 5000);
    assert.equal((await strategy.validate(claims)).userId, 'user-1');

    await prisma.authSession.update({
      where: { id: claims.sid },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });
    const refreshed = await service.refresh(initial.refreshToken);
    assert.equal(jwt.verify(refreshed.accessToken).sid, claims.sid);
    const extended = await prisma.authSession.findUniqueOrThrow({ where: { id: claims.sid } });
    assert.ok(Math.abs(extended.expiresAt.getTime() - Date.now() - 365 * 86400_000) < 5000);

    await prisma.authSession.update({
      where: { id: claims.sid },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });
    await strategy.validate(claims);
    const used = await prisma.authSession.findUniqueOrThrow({ where: { id: claims.sid } });
    assert.ok(Math.abs(used.expiresAt.getTime() - Date.now() - 365 * 86400_000) < 5000);

    await service.revoke(initial.refreshToken);
    await assert.rejects(() => service.refresh(initial.refreshToken), /expired/i);
    await assert.rejects(() => strategy.validate(claims), /revoked/i);
    const expired = await service.create('user-1');
    const expiredClaims = jwt.verify(expired.accessToken);
    await prisma.authSession.update({
      where: { id: expiredClaims.sid },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    await assert.rejects(() => service.refresh(expired.refreshToken), /expired/i);
    await assert.rejects(() => strategy.validate(expiredClaims), /revoked/i);
    await db.exec(`DELETE FROM "User" WHERE id = 'user-1'`);
    assert.equal(await prisma.authSession.count(), 0);
  } finally {
    if (prisma) await prisma.$disconnect();
    await server.stop().catch(() => {});
    await db.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
