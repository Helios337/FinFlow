-- The normalized vendor name (normalize_vendor in python/public_data.py), so that a
-- vendor's invoices and payments can be listed together.
ALTER TABLE reconciled_invoices ADD COLUMN vendor_key TEXT;
UPDATE reconciled_invoices SET vendor_key = upper(vendor_name);
ALTER TABLE reconciled_invoices ALTER COLUMN vendor_key SET NOT NULL;
