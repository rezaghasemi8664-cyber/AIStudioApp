IF COL_LENGTH(N'dbo.MarketDailyAdjustedSync', N'lastError') IS NULL
BEGIN
  ALTER TABLE dbo.MarketDailyAdjustedSync ADD lastError NVARCHAR(1000) NULL;
END;
