-- Index for per-user food usage counts over a date window (MCP food search
-- ranks foods by how often the user logged them recently).
CREATE INDEX IF NOT EXISTS idx_food_entries_user_id_entry_date
ON public.food_entries (user_id, entry_date)
INCLUDE (food_id);
