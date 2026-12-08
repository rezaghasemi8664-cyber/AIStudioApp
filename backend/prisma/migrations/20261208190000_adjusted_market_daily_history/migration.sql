IF OBJECT_ID(N'dbo.MarketDailyAdjusted', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.MarketDailyAdjusted (
    id INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_MarketDailyAdjusted PRIMARY KEY,
    symbol NVARCHAR(64) NOT NULL,
    [date] DATE NOT NULL,
    [open] FLOAT NOT NULL,
    [high] FLOAT NOT NULL,
    [low] FLOAT NOT NULL,
    [close] FLOAT NOT NULL,
    createdAt DATETIME2(3) NOT NULL CONSTRAINT DF_MarketDailyAdjusted_createdAt DEFAULT SYSUTCDATETIME(),
    updatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_MarketDailyAdjusted_updatedAt DEFAULT SYSUTCDATETIME()
  );
  CREATE UNIQUE INDEX UQ_MarketDailyAdjusted_symbol_date ON dbo.MarketDailyAdjusted(symbol, [date]);
  CREATE INDEX IX_MarketDailyAdjusted_symbol_date ON dbo.MarketDailyAdjusted(symbol, [date]);
END;

IF OBJECT_ID(N'dbo.MarketDailyAdjustedSync', N'U') IS NULL
BEGIN
  CREATE TABLE dbo.MarketDailyAdjustedSync (
    symbol NVARCHAR(64) NOT NULL CONSTRAINT PK_MarketDailyAdjustedSync PRIMARY KEY,
    status NVARCHAR(20) NOT NULL,
    lastAttemptMarketDate DATE NULL,
    oldestDate DATE NULL,
    newestDate DATE NULL,
    candleCount INT NOT NULL CONSTRAINT DF_MarketDailyAdjustedSync_candleCount DEFAULT 0,
    lastAttemptAt DATETIME2(3) NOT NULL CONSTRAINT DF_MarketDailyAdjustedSync_lastAttemptAt DEFAULT SYSUTCDATETIME(),
    lastSuccessfulAt DATETIME2(3) NULL,
    updatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_MarketDailyAdjustedSync_updatedAt DEFAULT SYSUTCDATETIME()
  );
  CREATE INDEX IX_MarketDailyAdjustedSync_status_marketDate ON dbo.MarketDailyAdjustedSync(status, lastAttemptMarketDate);
END;
