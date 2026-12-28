import type React from 'react';
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

// Pure-local (localStorage, no DB) keys for client-side chat display toggles.
// Persisted here rather than in user_preferences so the features stay
// entirely client-side.
const TOKEN_STATS_STORAGE_KEY = 'chat_token_stats';
const MESSAGE_TIMESTAMPS_STORAGE_KEY = 'chat_message_timestamps';

interface ChatbotVisibilityContextType {
  isChatOpen: boolean;
  openChat: () => void;
  /** Opens the chat on a coach's thread (null is Sparky). */
  openCoachChat: (coachId: string | null) => void;
  /** The coach whose thread is showing; null is Sparky. */
  activeCoachId: string | null;
  setActiveCoachId: (coachId: string | null) => void;
  closeChat: () => void;
  toggleChat: () => void;
  showTokenStats: boolean;
  setShowTokenStats: (value: boolean) => void;
  showMessageTimestamps: boolean;
  setShowMessageTimestamps: (value: boolean) => void;
}

const ChatbotVisibilityContext = createContext<
  ChatbotVisibilityContextType | undefined
>(undefined);

export const useChatbotVisibility = () => {
  const context = useContext(ChatbotVisibilityContext);
  if (!context) {
    throw new Error(
      'useChatbotVisibility must be used within a ChatbotVisibilityProvider'
    );
  }
  return context;
};

export const ChatbotVisibilityProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [activeCoachId, setActiveCoachId] = useState<string | null>(null);

  // Shared (not local) state so the settings Switch and the chat Thread, which
  // can be mounted simultaneously, stay in sync. Read once from localStorage on
  // init and mirror every change back, following ThemeContext.
  const [showTokenStats, setShowTokenStats] = useState<boolean>(
    () => localStorage.getItem(TOKEN_STATS_STORAGE_KEY) === 'true'
  );
  const [showMessageTimestamps, setShowMessageTimestamps] = useState<boolean>(
    () => localStorage.getItem(MESSAGE_TIMESTAMPS_STORAGE_KEY) !== 'false'
  );

  useEffect(() => {
    localStorage.setItem(TOKEN_STATS_STORAGE_KEY, String(showTokenStats));
  }, [showTokenStats]);

  useEffect(() => {
    localStorage.setItem(
      MESSAGE_TIMESTAMPS_STORAGE_KEY,
      String(showMessageTimestamps)
    );
  }, [showMessageTimestamps]);

  const openChat = () => setIsChatOpen(true);
  const openCoachChat = (coachId: string | null) => {
    setActiveCoachId(coachId);
    setIsChatOpen(true);
  };
  const closeChat = () => setIsChatOpen(false);
  const toggleChat = () => setIsChatOpen((prev) => !prev);

  return (
    <ChatbotVisibilityContext.Provider
      value={{
        isChatOpen,
        openChat,
        openCoachChat,
        activeCoachId,
        setActiveCoachId,
        closeChat,
        toggleChat,
        showTokenStats,
        setShowTokenStats,
        showMessageTimestamps,
        setShowMessageTimestamps,
      }}
    >
      {children}
    </ChatbotVisibilityContext.Provider>
  );
};
