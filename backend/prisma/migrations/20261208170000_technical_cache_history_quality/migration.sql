-- Additive counters for symbols that can be cached with limited or insufficient history.
IF COL_LENGTH(N'dbo.MarketTechnicalCacheVersion', N'limitedHistorySymbols') IS NULL
BEGIN
    ALTER TABLE [dbo].[MarketTechnicalCacheVersion]
      ADD [limitedHistorySymbols] INT NOT NULL
      CONSTRAINT [DF_MarketTechnicalCacheVersion_limitedHistorySymbols] DEFAULT (0);
END;

IF COL_LENGTH(N'dbo.MarketTechnicalCacheVersion', N'insufficientHistorySymbols') IS NULL
BEGIN
    ALTER TABLE [dbo].[MarketTechnicalCacheVersion]
      ADD [insufficientHistorySymbols] INT NOT NULL
      CONSTRAINT [DF_MarketTechnicalCacheVersion_insufficientHistorySymbols] DEFAULT (0);
END;
