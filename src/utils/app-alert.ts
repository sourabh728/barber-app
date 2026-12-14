import {
  enqueueAppAlert,
  type AppAlertButton,
  type AppAlertKind,
} from "@/utils/app-alert-state";

export function showAppAlert(
  title: string,
  message?: string,
  buttons?: AppAlertButton[],
  kind?: AppAlertKind,
) {
  const actions = buttons?.length ? buttons : [{ text: "OK" }];
  enqueueAppAlert({
    title,
    message,
    buttons: actions,
    kind: kind ?? (actions.length > 1 ? "info" : "error"),
  });
}
