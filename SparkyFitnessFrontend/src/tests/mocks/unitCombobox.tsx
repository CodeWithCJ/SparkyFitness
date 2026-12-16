import type { UnitComboboxGroup } from '@/components/UnitCombobox';

// Every row in the tree as a button, so a test can click a unit without opening
// the list. The real control has its own tests.
export const UnitCombobox = ({
  groups,
  onSelect,
}: {
  groups: UnitComboboxGroup[];
  onSelect: (value: string) => void;
}) => (
  <div>
    {groups
      .flatMap((group) => group.items)
      .map((item) => (
        <button
          key={item.value}
          type="button"
          data-value={item.value}
          data-testid={`select-unit-${item.value}`}
          onClick={() => onSelect(item.value)}
        >
          {item.content ?? item.label}
        </button>
      ))}
  </div>
);
