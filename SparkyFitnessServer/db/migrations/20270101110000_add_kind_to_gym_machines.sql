-- Migration: Fixed weights (dumbbells, kettlebells, fixed barbells) as a kind of gym machine
-- Date: 2027-01-01
-- Builds on #3990. A set of fixed weights is a name and the weights it comes
-- in (weight_stack), picked for a preset exercise like a machine, so it shares
-- the table, the preset link and the snapping. Existing rows stay machines.
ALTER TABLE public.gym_machines
    ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'machine';

ALTER TABLE public.gym_machines
    DROP CONSTRAINT IF EXISTS gym_machines_kind_check;
ALTER TABLE public.gym_machines
    ADD CONSTRAINT gym_machines_kind_check
    CHECK (kind IN ('machine', 'fixed_weight'));

-- Fixed weights are nothing without the weights they come in. Checked here,
-- as an update that clears the stack does not know the stored kind.
ALTER TABLE public.gym_machines
    DROP CONSTRAINT IF EXISTS gym_machines_fixed_weight_stack_check;
ALTER TABLE public.gym_machines
    ADD CONSTRAINT gym_machines_fixed_weight_stack_check
    CHECK (kind <> 'fixed_weight' OR weight_stack IS NOT NULL);
