// Android and other platforms: no Live Activities. Android's ongoing fasting
// notification is drawn natively from the widget snapshot. The iOS
// implementation is fastingLiveActivity.ios.ts.
export interface FastingActivityState {
  startMs: number;
  title: string;
  goalLabel: string;
}

export function showFastingActivity(_state: FastingActivityState): void {}

export function endFastingActivity(): void {}
