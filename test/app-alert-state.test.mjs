import assert from "node:assert/strict";
import test from "node:test";

import {
  dismissAppAlert,
  enqueueAppAlert,
  getAppAlertSnapshot,
  registerAppAlertHost,
  subscribeToAppAlerts,
} from "../src/utils/app-alert-state.ts";

test("queues feedback and runs each acknowledgement once", () => {
  let pressed = 0;
  const first = { title: "Payment successful", kind: "success", buttons: [{ text: "OK", onPress: () => { pressed += 1; } }] };
  const second = { title: "Payment failed", kind: "error", buttons: [{ text: "OK" }] };
  let updates = 0;
  const unsubscribe = subscribeToAppAlerts(() => { updates += 1; });

  enqueueAppAlert(first);
  enqueueAppAlert(second);
  assert.equal(getAppAlertSnapshot().alert, first);
  dismissAppAlert(first, first.buttons[0]);
  dismissAppAlert(first, first.buttons[0]);
  assert.equal(pressed, 1);
  assert.equal(getAppAlertSnapshot().alert, second);
  dismissAppAlert(second, second.buttons[0]);
  assert.equal(getAppAlertSnapshot().alert, undefined);
  assert.equal(updates, 4);
  unsubscribe();
});

test("prefers an active modal host and falls back when it closes", () => {
  const root = Symbol("root");
  const modal = Symbol("modal");
  const alert = { title: "Unable to update", kind: "error", buttons: [{ text: "OK" }] };
  enqueueAppAlert(alert);
  const unregisterModal = registerAppAlertHost(modal, 1);
  const unregisterRoot = registerAppAlertHost(root, 0);
  assert.equal(getAppAlertSnapshot().host, modal);
  unregisterModal();
  assert.equal(getAppAlertSnapshot().host, root);
  assert.equal(getAppAlertSnapshot().alert, alert);
  dismissAppAlert(alert, alert.buttons[0]);
  unregisterRoot();
  assert.equal(getAppAlertSnapshot().host, undefined);
});

test("confirmation runs only the selected action", () => {
  const selected = [];
  const alert = {
    title: "Delete service?",
    kind: "info",
    buttons: [
      { text: "Cancel", style: "cancel", onPress: () => selected.push("cancel") },
      { text: "Delete", style: "destructive", onPress: () => selected.push("delete") },
    ],
  };
  enqueueAppAlert(alert);
  dismissAppAlert(alert, alert.buttons[1]);
  dismissAppAlert(alert, alert.buttons[0]);
  assert.deepEqual(selected, ["delete"]);
  assert.equal(getAppAlertSnapshot().alert, undefined);
});
