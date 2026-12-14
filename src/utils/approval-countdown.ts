export function approvalSecondsRemaining(deadline: number, now: number) {
  return Math.min(60, Math.max(0, Math.ceil((deadline - now) / 1000)));
}
