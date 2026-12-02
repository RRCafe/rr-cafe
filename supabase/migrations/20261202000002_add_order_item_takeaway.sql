-- Migration: Add per-item takeaway tracking on order_items
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS is_takeaway BOOLEAN NOT NULL DEFAULT FALSE;

-- Backfill historical dine_out order items so existing takeaway receipts keep (T) & counts accurate
UPDATE public.order_items oi
SET is_takeaway = TRUE
FROM public.orders o
WHERE oi.order_id = o.id
  AND o.order_type = 'dine_out'
  AND oi.is_takeaway = FALSE;
