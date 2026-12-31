-- Match maker, taker, replaced and triggered orders without scanning all fills.
CREATE INDEX "ExchangeEvent_orders_gin" ON "ExchangeEvent"
USING GIN ((effects -> 'orders') jsonb_path_ops);
