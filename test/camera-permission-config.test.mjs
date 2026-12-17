import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { getPrebuildConfigAsync } from "@expo/prebuild-config";
import { compileModsAsync } from "expo/config-plugins.js";

test("a fresh Android prebuild includes camera permission for QR scanning", async () => {
  const projectRoot = fileURLToPath(new URL("..", import.meta.url));
  const { exp } = await getPrebuildConfigAsync(projectRoot, { platforms: ["android"] });
  const result = await compileModsAsync(exp, {
    projectRoot: path.join(tmpdir(), randomUUID()),
    platforms: ["android"],
    introspect: true,
  });
  const permissions = result._internal.modResults.android.manifest.manifest["uses-permission"];
  const camera = permissions.filter((item) => item.$["android:name"] === "android.permission.CAMERA");

  assert.equal(camera.length, 1);
  assert.notEqual(camera[0].$["tools:node"], "remove");
});
