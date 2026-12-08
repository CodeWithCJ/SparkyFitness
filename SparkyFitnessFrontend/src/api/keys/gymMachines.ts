export const gymMachineKeys = {
  all: ['gym-machines'] as const,
  lists: () => [...gymMachineKeys.all, 'list'] as const,
};
