IF OBJECT_ID(N'dbo.MarketDailyAdjustedStage', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.MarketDailyAdjustedStage (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_MarketDailyAdjustedStage PRIMARY KEY,
    runDate DATE NOT NULL,
    symbol NVARCHAR(64) NOT NULL,
    [date] DATE NOT NULL,
    [open] FLOAT NOT NULL,
    [high] FLOAT NOT NULL,
    [low] FLOAT NOT NULL,
    [close] FLOAT NOT NULL
  );
  CREATE UNIQUE INDEX UQ_MarketDailyAdjustedStage_runDate_symbol_date
    ON dbo.MarketDailyAdjustedStage(runDate, symbol, [date]);
  CREATE INDEX IX_MarketDailyAdjustedStage_runDate_symbol
    ON dbo.MarketDailyAdjustedStage(runDate, symbol);
END;