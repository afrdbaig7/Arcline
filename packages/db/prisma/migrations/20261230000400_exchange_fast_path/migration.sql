-- One request and one transaction per accepted command. The journal and its
-- projections share the exact same payload, even for stops with multiple fills.
CREATE FUNCTION arcline_commit(p_sequence bigint, p_entry jsonb)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  effects jsonb := p_entry->'effects';
BEGIN
  UPDATE "ExchangeHead" SET "sequence" = p_sequence
  WHERE "id" = 1 AND "sequence" = p_sequence - 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stale journal cursor for sequence %', p_sequence;
  END IF;

  INSERT INTO "ExchangeEvent"
    ("sequence", "version", "recordedAt", "userId", "requestKey", "command", "receipt", "effects")
  VALUES (p_sequence, (p_entry->>'version')::integer, (p_entry->>'recordedAt')::timestamp,
          p_entry->>'userId', p_entry->>'requestKey', p_entry->'command', p_entry->'receipt', effects);

  INSERT INTO "LedgerTransfer"
    ("sequence","line","asset","source","destination","amount","reason","reference")
  SELECT p_sequence, idx - 1, leg->>'asset', leg->>'source', leg->>'destination',
         (leg->>'amount')::bigint, leg->>'reason', leg->>'reference'
  FROM jsonb_array_elements(p_entry->'transfers') WITH ORDINALITY AS legs(leg,idx);

  INSERT INTO "Order"
    ("id","userId","market","price","qty","filledQty","side","type","status",
     "createdAt","updatedAt","displayQty","triggerPrice","triggeredAt")
  SELECT "id","userId","market","price","qty","filledQty","side","type","status",
         "createdAt","updatedAt","displayQty","triggerPrice","triggeredAt"
  FROM jsonb_populate_recordset(NULL::"Order",effects->'orders')
  ON CONFLICT ("id") DO UPDATE SET
    "filledQty" = EXCLUDED."filledQty", "status" = EXCLUDED."status",
    "updatedAt" = EXCLUDED."updatedAt", "triggeredAt" = EXCLUDED."triggeredAt";

  -- Use the plan's original order for the sequence tiebreaker on fills with
  -- the same timestamp. Let PostgreSQL assign the sequence from its default.
  INSERT INTO "Fill"
    ("id","price","askedQty","filledQty","asset","side","type","makerId",
     "takerId","makerOrderId","takerOrderId","createdAt","updatedAt")
  SELECT f."id",f."price",f."askedQty",f."filledQty",f."asset",f."side",f."type",
         f."makerId",f."takerId",f."makerOrderId",f."takerOrderId",f."createdAt",f."createdAt"
  FROM jsonb_array_elements(effects->'fills') WITH ORDINALITY AS fills(item,idx)
  CROSS JOIN LATERAL jsonb_populate_record(NULL::"Fill",item) AS f
  ORDER BY idx;
  RETURN p_sequence;
END
$$;

-- The chart uses a separate clock for practice data. Keep the ordering keys
-- and values together so a single market can be read without the other fills.
CREATE INDEX "Fill_chart_idx" ON "Fill"
  ("asset", (COALESCE("chartTime","createdAt")), "createdAt", "sequence")
  INCLUDE ("price","filledQty");
