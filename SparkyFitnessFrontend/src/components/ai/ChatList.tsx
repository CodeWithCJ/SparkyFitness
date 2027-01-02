import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, MoreHorizontal, Plus } from 'lucide-react';
import {
  SPARKY_CHAT_TITLE_MAX_LENGTH,
  type SparkyChatSummary,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { relativeTime } from '@/pages/Social/socialCopy';

interface ChatListProps {
  /** Last used first, as the server sends them. */
  chats: SparkyChatSummary[];
  /** The chat on screen; undefined is a new one without messages. */
  openChat: SparkyChatSummary | undefined;
  onOpen: (chat: SparkyChatSummary) => void;
  onNew: () => void;
  onRename: (chat: SparkyChatSummary, title: string) => void;
  onDelete: (chat: SparkyChatSummary) => void;
}

/** The open chat's name, which opens the list of chats, and a New button. */
export function ChatList({
  chats,
  openChat,
  onOpen,
  onNew,
  onRename,
  onDelete,
}: ChatListProps) {
  const { t, i18n } = useTranslation();
  const [isListOpen, setIsListOpen] = useState(false);
  const [renaming, setRenaming] = useState<SparkyChatSummary | null>(null);
  const [draft, setDraft] = useState('');

  const nameOf = (chat: SparkyChatSummary) =>
    chat.title ?? t('chat.list.untitled');
  const title = draft.trim();

  return (
    <div className="flex items-center gap-2">
      <Popover open={isListOpen} onOpenChange={setIsListOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className="h-9 min-w-0 flex-1 justify-between font-normal"
          >
            <span className="truncate">
              {openChat ? nameOf(openChat) : t('chat.list.newChat')}
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={t('chat.list.label')}
          className="max-h-[60vh] w-[min(28rem,calc(100vw-2rem))] overflow-y-auto p-1"
        >
          {chats.length === 0 && (
            <p className="p-3 text-sm text-muted-foreground">
              {t('chat.list.empty')}
            </p>
          )}
          <ul>
            {chats.map((chat) => {
              const isOpen = !!openChat && chat.id === openChat.id;
              return (
                <li
                  key={chat.id ?? 'original'}
                  className={cn(
                    'flex items-center rounded-sm hover:bg-accent',
                    isOpen && 'bg-accent'
                  )}
                >
                  <button
                    type="button"
                    aria-current={isOpen}
                    className="min-w-0 flex-1 px-3 py-2 text-left"
                    onClick={() => {
                      setIsListOpen(false);
                      onOpen(chat);
                    }}
                  >
                    <span
                      className={cn(
                        'block truncate text-sm',
                        isOpen && 'font-semibold'
                      )}
                    >
                      {nameOf(chat)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {relativeTime(chat.last_message_at, i18n.language)}
                    </span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="shrink-0"
                        aria-label={t('chat.list.options', {
                          name: nameOf(chat),
                        })}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => {
                          setIsListOpen(false);
                          setDraft(chat.title ?? '');
                          setRenaming(chat);
                        }}
                      >
                        {t('chat.list.rename')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-destructive"
                        onSelect={() => {
                          setIsListOpen(false);
                          onDelete(chat);
                        }}
                      >
                        {t('chat.list.delete')}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              );
            })}
          </ul>
        </PopoverContent>
      </Popover>
      <Button variant="outline" className="h-9 shrink-0" onClick={onNew}>
        <Plus className="h-4 w-4" />
        {t('chat.list.new')}
      </Button>

      <Dialog
        open={!!renaming}
        onOpenChange={(open) => !open && setRenaming(null)}
      >
        <DialogContent aria-describedby={undefined}>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!renaming || !title) return;
              onRename(renaming, title);
              setRenaming(null);
            }}
          >
            <DialogHeader>
              <DialogTitle>{t('chat.list.renameTitle')}</DialogTitle>
            </DialogHeader>
            <Input
              aria-label={t('chat.list.name')}
              maxLength={SPARKY_CHAT_TITLE_MAX_LENGTH}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenaming(null)}
              >
                {t('chat.list.cancel')}
              </Button>
              <Button type="submit" disabled={!title}>
                {t('chat.list.save')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
