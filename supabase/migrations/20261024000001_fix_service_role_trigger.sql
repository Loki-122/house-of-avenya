  -- House of Avenya � Fix service-role authorization in payment-field protection trigger
  -- Created: 2026-10-24
  --
  -- The previous trigger (protect_payment_fields) used session_user to detect the
  -- service role. session_user reflects the original login role (e.g. authenticator
  -- or postgres), not the role assumed via SET ROLE for service-role requests, so
  -- trusted server-side updates performed with the service-role key were rejected
  -- with "Cannot modify payment-sensitive fields".
  --
  -- current_user reflects the effective role after SET ROLE and is 'service_role'
  -- for service-role requests. This migration updates the check accordingly while
  -- preserving protection for customers and admins.

  CREATE OR REPLACE FUNCTION public.protect_payment_fields()
  RETURNS trigger
  LANGUAGE plpgsql
  SECURITY INVOKER 
  SET search_path = ''
  AS $$
  BEGIN
    -- Allow service_role (used by server-side Razorpay routes).
    -- Service-role requests assume the service_role role via SET ROLE, so
    -- current_user (not session_user) reflects it correctly.
    IF current_user = 'service_role' THEN
      RETURN NEW;
    END IF;

    -- Allow admins (authenticated users with admin role)
    IF public.is_admin() THEN
      RETURN NEW;
    END IF;

    -- For regular customers, reject changes to payment-sensitive fields
    IF (OLD.payment_status IS DISTINCT FROM NEW.payment_status)
      OR (OLD.total IS DISTINCT FROM NEW.total)
      OR (OLD.subtotal IS DISTINCT FROM NEW.subtotal)
      OR (OLD.shipping_cost IS DISTINCT FROM NEW.shipping_cost)
      OR (OLD.discount_amount IS DISTINCT FROM NEW.discount_amount)
      OR (OLD.razorpay_order_id IS DISTINCT FROM NEW.razorpay_order_id)
      OR (OLD.razorpay_payment_id IS DISTINCT FROM NEW.razorpay_payment_id)
      OR (OLD.razorpay_signature IS DISTINCT FROM NEW.razorpay_signature)
    THEN
      RAISE EXCEPTION 'Cannot modify payment-sensitive fields: payment_status, totals, or Razorpay fields';
    END IF;

    RETURN NEW;
  END;
  $$;
