import type { SocialPerson } from '@workspace/shared';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join('')
    .toLocaleUpperCase();

export const SocialAvatar = ({
  person,
  className,
}: {
  person: SocialPerson;
  className?: string;
}) => (
  <Avatar className={cn('h-10 w-10', className)}>
    {person.avatar_url && <AvatarImage src={person.avatar_url} alt="" />}
    <AvatarFallback className="bg-primary/10 text-sm font-medium text-primary">
      {initials(person.display_name)}
    </AvatarFallback>
  </Avatar>
);
