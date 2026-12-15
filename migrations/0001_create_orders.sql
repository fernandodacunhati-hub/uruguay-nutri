CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  external_reference TEXT NOT NULL UNIQUE,
  mp_order_id TEXT UNIQUE,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  department TEXT NOT NULL,
  locality TEXT NOT NULL,
  address TEXT,
  notes TEXT,
  items_json TEXT NOT NULL,
  total_amount INTEGER NOT NULL,
  total_paid_amount REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'UYU',
  status TEXT NOT NULL,
  mp_status TEXT,
  mp_response TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_mp_order_id ON orders(mp_order_id);
