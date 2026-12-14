export type AppAlertKind = "success" | "error" | "info";

export type AppAlertButton = {
  text: string;
  onPress?: () => void;
  style?: "default" | "cancel" | "destructive";
};

export type AppAlert = {
  title: string;
  message?: string;
  buttons: AppAlertButton[];
  kind: AppAlertKind;
};

type Snapshot = {
  alert: AppAlert | undefined;
  host: symbol | undefined;
};

const listeners = new Set<() => void>();
const hosts = new Map<symbol, number>();
let queue: AppAlert[] = [];
let snapshot: Snapshot = { alert: undefined, host: undefined };

function publish() {
  let host: symbol | undefined;
  let priority = -Infinity;
  for (const [id, value] of hosts) {
    if (value >= priority) {
      priority = value;
      host = id;
    }
  }
  snapshot = { alert: queue[0], host };
  listeners.forEach((listener) => listener());
}

export function subscribeToAppAlerts(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getAppAlertSnapshot() {
  return snapshot;
}

export function registerAppAlertHost(id: symbol, priority: number) {
  hosts.set(id, priority);
  publish();
  return () => {
    hosts.delete(id);
    publish();
  };
}

export function enqueueAppAlert(alert: AppAlert) {
  queue = [...queue, alert];
  publish();
}

export function dismissAppAlert(alert: AppAlert, button: AppAlertButton) {
  if (queue[0] !== alert || !alert.buttons.includes(button)) return;
  queue = queue.slice(1);
  publish();
  button.onPress?.();
}
