-- Migration: Add an optional photo to gym machines
-- Date: 2026-12-07
-- Issue: #3990 (stage 2: machine photo + editing settings during a workout)

-- One photo per machine: the web path of the uploaded file
-- (/uploads/gym_machines/<machine id>/<file>), or NULL when there is none.
ALTER TABLE public.gym_machines
    ADD COLUMN IF NOT EXISTS image_url TEXT;
