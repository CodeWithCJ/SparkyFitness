// Compare displayed names after translation. A custom category can share a
// system category's name in one language but be distinct in another.
export function mealTypeLabels<T extends { id: string }>(
  types: readonly T[],
  displayName: (type: T) => string,
  qualify: (name: string, type: T) => string
): Map<string, string> {
  const labels = new Map<string, string>();
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const key = (name: string) => name.trim().toLowerCase();

  for (const type of types) {
    const name = displayName(type);
    labels.set(type.id, name);
    if (seen.has(key(name))) duplicates.add(key(name));
    seen.add(key(name));
  }

  for (const type of types) {
    const name = labels.get(type.id)!;
    if (!duplicates.has(key(name))) continue;
    const qualified = qualify(name, type);
    // A custom category can itself be named like a qualified label.
    let label = qualified;
    let suffix = 2;
    while (seen.has(key(label))) label = `${qualified} (${suffix++})`;
    seen.add(key(label));
    labels.set(type.id, label);
  }
  return labels;
}
