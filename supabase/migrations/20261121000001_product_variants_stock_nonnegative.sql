-- Prevent negative stock at the database level.
ALTER TABLE public.product_variants
  ADD CONSTRAINT product_variants_stock_nonnegative
  CHECK (stock >= 0);
