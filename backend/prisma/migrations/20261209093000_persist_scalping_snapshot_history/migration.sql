IF OBJECT_ID(N'dbo.ScalpingSnapshotHistory', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ScalpingSnapshotHistory (
        id BIGINT IDENTITY(1,1) NOT NULL,
        symbol NVARCHAR(32) NOT NULL,
        marketDate DATE NOT NULL,
        capturedAt DATETIME2 NOT NULL,
        lastPrice FLOAT NOT NULL,
        realBuyVolume FLOAT NOT NULL,
        realSellVolume FLOAT NOT NULL,
        CONSTRAINT PK_ScalpingSnapshotHistory PRIMARY KEY CLUSTERED (id),
        CONSTRAINT UQ_ScalpingSnapshotHistory_MarketDate_Symbol_CapturedAt
            UNIQUE NONCLUSTERED (marketDate, symbol, capturedAt)
    );

    CREATE NONCLUSTERED INDEX IX_ScalpingSnapshotHistory_MarketDate_CapturedAt
        ON dbo.ScalpingSnapshotHistory (marketDate, capturedAt DESC)
        INCLUDE (symbol, lastPrice, realBuyVolume, realSellVolume);
END;
