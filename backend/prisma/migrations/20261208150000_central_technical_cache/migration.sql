-- Durable, versioned per-symbol technical cache.
-- Additive migration: existing market/history tables and records are untouched.

IF OBJECT_ID(N'[dbo].[MarketTechnicalCacheVersion]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[MarketTechnicalCacheVersion] (
        [id] INT IDENTITY(1,1) NOT NULL,
        [marketDate] DATE NOT NULL,
        [status] NVARCHAR(20) NOT NULL,
        [expectedSymbols] INT NOT NULL CONSTRAINT [DF_MarketTechnicalCacheVersion_expectedSymbols] DEFAULT (0),
        [processedSymbols] INT NOT NULL CONSTRAINT [DF_MarketTechnicalCacheVersion_processedSymbols] DEFAULT (0),
        [failedSymbols] INT NOT NULL CONSTRAINT [DF_MarketTechnicalCacheVersion_failedSymbols] DEFAULT (0),
        [source] NVARCHAR(50) NULL,
        [startedAt] DATETIME2 NOT NULL CONSTRAINT [DF_MarketTechnicalCacheVersion_startedAt] DEFAULT SYSDATETIME(),
        [completedAt] DATETIME2 NULL,
        [publishedAt] DATETIME2 NULL,
        [errorMessage] NVARCHAR(2000) NULL,
        CONSTRAINT [PK_MarketTechnicalCacheVersion] PRIMARY KEY CLUSTERED ([id]),
        CONSTRAINT [CK_MarketTechnicalCacheVersion_status]
          CHECK ([status] IN ('BUILDING','READY','ACTIVE','FAILED','ARCHIVED')),
        CONSTRAINT [CK_MarketTechnicalCacheVersion_counts]
          CHECK ([expectedSymbols] >= 0 AND [processedSymbols] >= 0 AND [failedSymbols] >= 0)
    );
END;

IF OBJECT_ID(N'[dbo].[MarketTechnicalCacheSymbol]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[MarketTechnicalCacheSymbol] (
        [id] INT IDENTITY(1,1) NOT NULL,
        [versionId] INT NOT NULL,
        [symbol] NVARCHAR(100) NOT NULL,
        [candleCount] INT NOT NULL,
        [payloadJson] NVARCHAR(MAX) NOT NULL,
        [calculatedAt] DATETIME2 NOT NULL CONSTRAINT [DF_MarketTechnicalCacheSymbol_calculatedAt] DEFAULT SYSDATETIME(),
        CONSTRAINT [PK_MarketTechnicalCacheSymbol] PRIMARY KEY CLUSTERED ([id]),
        CONSTRAINT [FK_MarketTechnicalCacheSymbol_Version]
          FOREIGN KEY ([versionId]) REFERENCES [dbo].[MarketTechnicalCacheVersion]([id]) ON DELETE CASCADE,
        CONSTRAINT [UQ_MarketTechnicalCacheSymbol_version_symbol] UNIQUE ([versionId], [symbol])
    );
END;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'[dbo].[MarketTechnicalCacheVersion]')
      AND name = N'IX_MarketTechnicalCacheVersion_status_marketDate'
)
    CREATE INDEX [IX_MarketTechnicalCacheVersion_status_marketDate]
      ON [dbo].[MarketTechnicalCacheVersion]([status], [marketDate]);

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'[dbo].[MarketTechnicalCacheVersion]')
      AND name = N'IX_MarketTechnicalCacheVersion_marketDate_startedAt'
)
    CREATE INDEX [IX_MarketTechnicalCacheVersion_marketDate_startedAt]
      ON [dbo].[MarketTechnicalCacheVersion]([marketDate], [startedAt]);

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'[dbo].[MarketTechnicalCacheSymbol]')
      AND name = N'IX_MarketTechnicalCacheSymbol_symbol_versionId'
)
    CREATE INDEX [IX_MarketTechnicalCacheSymbol_symbol_versionId]
      ON [dbo].[MarketTechnicalCacheSymbol]([symbol], [versionId]);

-- Exactly one published version is visible to readers at a time.
IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'[dbo].[MarketTechnicalCacheVersion]')
      AND name = N'UX_MarketTechnicalCacheVersion_single_active'
)
    CREATE UNIQUE INDEX [UX_MarketTechnicalCacheVersion_single_active]
      ON [dbo].[MarketTechnicalCacheVersion]([status])
      WHERE [status] = N'ACTIVE';
