-- Migration: Maintain orders/order_items/menu_items integrity, add optional POS customer fields, and add reporting indexes

-- 1. Ensure packaging fee columns exist on pricing_config (idempotent)
ALTER TABLE public.pricing_config
  ADD COLUMN IF NOT EXISTS packaging_fee NUMERIC(10,2) DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS packaging_fee_type TEXT DEFAULT 'per_order';

-- 2. Add optional POS customer details & packaging fee snapshot to orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_name TEXT,
  ADD COLUMN IF NOT EXISTS customer_phone TEXT,
  ADD COLUMN IF NOT EXISTS packaging_fee NUMERIC(10,2) DEFAULT 0.00;

-- 3. Fix order_items -> menu_items foreign key so deleting menu items preserves orders
ALTER TABLE public.order_items
  DROP CONSTRAINT IF EXISTS order_items_menu_item_id_fkey;

ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_menu_item_id_fkey
  FOREIGN KEY (menu_item_id) REFERENCES public.menu_items(id) ON DELETE SET NULL;

-- 4. Performance indexes for >1000 orders reporting & history
CREATE INDEX IF NOT EXISTS idx_orders_status_created_at
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_orders_created_at_desc
  ON public.orders (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_items_order_id
  ON public.order_items (order_id);

CREATE INDEX IF NOT EXISTS idx_order_items_menu_item_id
  ON public.order_items (menu_item_id);

-- 5. Safe atomic RPC for deleting a menu item while marking historical order_items as 'deleted'
CREATE OR REPLACE FUNCTION public.delete_menu_item_safe(p_item_id UUID)
RETURNS TABLE(deleted BOOLEAN, image_url TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_image_url TEXT;
  v_is_owner BOOLEAN;
BEGIN
  SELECT (
    (auth.jwt() ->> 'email' = 'ashraqmohideen@gmail.com')
    OR EXISTS (SELECT 1 FROM public.owner WHERE id = auth.uid())
  ) INTO v_is_owner;

  IF NOT COALESCE(v_is_owner, FALSE) THEN
    RAISE EXCEPTION 'Permission denied: only owners can delete menu items';
  END IF;

  -- Preserve historical order records and mark references to deleted menu item as 'deleted'
  UPDATE public.order_items
  SET menu_item_id = NULL,
      item_name = 'deleted'
  WHERE menu_item_id = p_item_id;

  DELETE FROM public.menu_items
  WHERE id = p_item_id
  RETURNING menu_items.image_url INTO v_image_url;

  IF NOT FOUND THEN
    RETURN QUERY SELECT FALSE, NULL::TEXT;
  ELSE
    RETURN QUERY SELECT TRUE, v_image_url;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_menu_item_safe(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_menu_item_safe(UUID) TO authenticated;
