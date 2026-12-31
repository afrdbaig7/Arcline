ALTER TABLE "Fill" ADD COLUMN "chartTime" TIMESTAMP(3);

CREATE TABLE "ExchangeHead" (
  "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
  "sequence" BIGINT NOT NULL CHECK ("sequence" >= 0)
);

CREATE TABLE "ExchangeEvent" (
  "sequence" BIGINT PRIMARY KEY CHECK ("sequence" >= 0),
  "version" INTEGER NOT NULL,
  "recordedAt" TIMESTAMP(3) NOT NULL,
  "userId" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "command" JSONB NOT NULL,
  "receipt" JSONB NOT NULL,
  "effects" JSONB NOT NULL
);
CREATE UNIQUE INDEX "ExchangeEvent_userId_requestKey_key" ON "ExchangeEvent"("userId","requestKey");

CREATE TABLE "LedgerTransfer" (
  "sequence" BIGINT NOT NULL REFERENCES "ExchangeEvent"("sequence") ON DELETE RESTRICT ON UPDATE CASCADE,
  "line" INTEGER NOT NULL CHECK ("line" >= 0),
  "asset" TEXT NOT NULL CHECK ("asset" IN ('INR','AXIS','TATA')),
  "source" TEXT NOT NULL,
  "destination" TEXT NOT NULL,
  "amount" BIGINT NOT NULL CHECK ("amount" > 0),
  "reason" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  PRIMARY KEY ("sequence","line"),
  CHECK ("source" <> "destination")
);
CREATE INDEX "LedgerTransfer_source_sequence_idx" ON "LedgerTransfer"("source","sequence");
CREATE INDEX "LedgerTransfer_destination_sequence_idx" ON "LedgerTransfer"("destination","sequence");

CREATE FUNCTION arcline_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END
$$;
CREATE TRIGGER journal_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "ExchangeEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION arcline_append_only();
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON "LedgerTransfer"
  FOR EACH STATEMENT EXECUTE FUNCTION arcline_append_only();
