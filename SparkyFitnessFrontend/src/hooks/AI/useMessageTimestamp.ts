import { useCallback, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuiState } from '@assistant-ui/react';
import {
  isValidTimeZone,
  localDateToDay,
  readChatMessageCreatedAt,
  todayInZone,
} from '@workspace/shared';
import { useChatbotVisibility } from '@/contexts/ChatbotVisibilityContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  formatChatMessageTimestamp,
  type FormattedChatTimestamp,
} from '@/utils/chatTimestamp';

const CALENDAR_DAY_POLL_MS = 60_000;
const calendarDayListeners = new Set<() => void>();
let calendarDayTimer: ReturnType<typeof setInterval> | null = null;

function notifyCalendarDayListeners() {
  calendarDayListeners.forEach((listener) => listener());
}

function subscribeCalendarDay(listener: () => void): () => void {
  calendarDayListeners.add(listener);
  if (calendarDayListeners.size === 1) {
    calendarDayTimer = setInterval(
      notifyCalendarDayListeners,
      CALENDAR_DAY_POLL_MS
    );
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', notifyCalendarDayListeners);
    }
  }
  return () => {
    calendarDayListeners.delete(listener);
    if (calendarDayListeners.size === 0) {
      if (calendarDayTimer !== null) {
        clearInterval(calendarDayTimer);
        calendarDayTimer = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener(
          'visibilitychange',
          notifyCalendarDayListeners
        );
      }
    }
  };
}

export function useMessageTimestamp(): FormattedChatTimestamp | null {
  const { t, i18n } = useTranslation();
  const { showMessageTimestamps } = useChatbotVisibility();
  const { timeFormat, timezone } = usePreferences();
  const validZone =
    timezone && isValidTimeZone(timezone) ? timezone : undefined;
  const getTodaySnapshot = useCallback(
    () => (validZone ? todayInZone(validZone) : localDateToDay(new Date())),
    [validZone]
  );
  const today = useSyncExternalStore(subscribeCalendarDay, getTodaySnapshot);
  const isThinking = useAuiState((s) => {
    const m = s.message;
    if (m.role !== 'assistant' || m.status?.type !== 'running') return false;
    return !m.content?.some(
      (p) => (p.type === 'text' && p.text.length > 0) || p.type === 'tool-call'
    );
  });
  const createdAtMs = useAuiState((s) => {
    const createdAt = readChatMessageCreatedAt(s.message);
    return createdAt ? createdAt.getTime() : null;
  });

  if (!showMessageTimestamps || isThinking || createdAtMs === null) {
    return null;
  }

  const locale = i18n.resolvedLanguage ?? i18n.language ?? 'en-US';
  return formatChatMessageTimestamp(new Date(createdAtMs), {
    today,
    locale,
    timeZone: validZone,
    timeFormat,
    t,
  });
}
