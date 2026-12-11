-- DEPRECATED: the EasyPost columns (service_code, easypost_rate_id) are already part of
-- SHOPPING_SYSTEM_MIGRATION_MARIADB.sql. Do not run this file separately.

-- EasyPost Integration Schema Extension
-- Adds support for storing EasyPost rate IDs for shipping options

USE smartdevice;

-- Add EasyPost rate ID column to shipping_options table
-- This stores the rate ID from EasyPost so we can create shipments later
ALTER TABLE shipping_options
ADD COLUMN easypost_rate_id VARCHAR(255) NULL AFTER estimated_delivery_max_days,
ADD COLUMN service_code VARCHAR(50) NULL AFTER carrier_code;

-- Add index for EasyPost rate lookups
CREATE INDEX idx_shipping_options_easypost_rate_id ON shipping_options(easypost_rate_id);
