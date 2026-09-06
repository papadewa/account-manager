CREATE TABLE commerce_product_prices (
  product_code TEXT PRIMARY KEY CHECK(product_code IN ('PRO_MONTHLY', 'PRO_YEARLY', 'PRO_LIFETIME')),
  standard_price INTEGER NOT NULL CHECK(standard_price > 0 AND standard_price <= 1000000000),
  founder_price INTEGER NOT NULL CHECK(founder_price > 0 AND founder_price <= standard_price),
  revision INTEGER NOT NULL DEFAULT 0 CHECK(revision >= 0),
  updated_at TIMESTAMPTZ(3) NOT NULL
);

INSERT INTO commerce_product_prices (product_code, standard_price, founder_price, revision, updated_at) VALUES
  ('PRO_MONTHLY', 19900, 15900, 0, CURRENT_TIMESTAMP),
  ('PRO_YEARLY', 89900, 79900, 0, CURRENT_TIMESTAMP),
  ('PRO_LIFETIME', 149900, 129900, 0, CURRENT_TIMESTAMP);
