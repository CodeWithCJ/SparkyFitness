export const chatbotKeys = {
  all: ['chatbot'] as const,
  history: (
    autoClearSetting: string,
    coachId: string | null = null,
    chatId: string | null = null
  ) =>
    [
      ...chatbotKeys.all,
      'history',
      autoClearSetting,
      coachId ?? 'sparky',
      chatId ?? 'original',
    ] as const,
  chats: (profileId: string) =>
    [...chatbotKeys.all, 'chats', profileId] as const,
  preferences: () => [...chatbotKeys.all, 'preferences'] as const,
  todaysNutrition: (date: string) =>
    [...chatbotKeys.all, 'todaysNutrition', date] as const,
};
