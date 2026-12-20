-- Preserve option-chain snapshots and the ranked suggestions produced from each snapshot.
-- Retention is enforced by the application at 90 days.
IF OBJECT_ID(N'[dbo].[OptionMarketSnapshotHistory]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[OptionMarketSnapshotHistory] (
        [id] INT IDENTITY(1,1) NOT NULL,
        [snapshotAt] DATETIME2 NOT NULL,
        [bucketAt] DATETIME2 NOT NULL,
        [contractCount] INT NOT NULL,
        [contractsJson] NVARCHAR(MAX) NOT NULL,
        [analysisJson] NVARCHAR(MAX) NOT NULL,
        [source] NVARCHAR(50) NOT NULL,
        [fetchedAt] DATETIME2 NOT NULL,
        [createdAt] DATETIME2 NOT NULL CONSTRAINT [DF_OptionMarketSnapshotHistory_createdAt] DEFAULT SYSDATETIME(),
        CONSTRAINT [PK_OptionMarketSnapshotHistory] PRIMARY KEY CLUSTERED ([id]),
        CONSTRAINT [UQ_OptionMarketSnapshotHistory_bucketAt] UNIQUE ([bucketAt]),
        CONSTRAINT [CK_OptionMarketSnapshotHistory_contractCount] CHECK ([contractCount] >= 0)
    );
    CREATE INDEX [IX_OptionMarketSnapshotHistory_snapshotAt]
        ON [dbo].[OptionMarketSnapshotHistory] ([snapshotAt]);
END;

IF OBJECT_ID(N'[dbo].[OptionMarketSignalSnapshot]', N'U') IS NULL
BEGIN
    CREATE TABLE [dbo].[OptionMarketSignalSnapshot] (
        [id] INT IDENTITY(1,1) NOT NULL,
        [snapshotHistoryId] INT NOT NULL,
        [snapshotAt] DATETIME2 NOT NULL,
        [contractSymbol] NVARCHAR(100) NOT NULL,
        [baseSymbol] NVARCHAR(100) NULL,
        [optionKind] NVARCHAR(10) NULL,
        [score] INT NOT NULL,
        [entryPrice] FLOAT NULL,
        [exitPrice] FLOAT NULL,
        [spreadPercent] FLOAT NULL,
        [expiryDays] INT NULL,
        [signalJson] NVARCHAR(MAX) NOT NULL,
        [createdAt] DATETIME2 NOT NULL CONSTRAINT [DF_OptionMarketSignalSnapshot_createdAt] DEFAULT SYSDATETIME(),
        CONSTRAINT [PK_OptionMarketSignalSnapshot] PRIMARY KEY CLUSTERED ([id]),
        CONSTRAINT [UQ_OptionMarketSignalSnapshot_snapshot_contract] UNIQUE ([snapshotHistoryId], [contractSymbol])
    );
    CREATE INDEX [IX_OptionMarketSignalSnapshot_snapshotAt]
        ON [dbo].[OptionMarketSignalSnapshot] ([snapshotAt]);
    CREATE INDEX [IX_OptionMarketSignalSnapshot_contract_snapshot]
        ON [dbo].[OptionMarketSignalSnapshot] ([contractSymbol], [snapshotAt]);
    CREATE INDEX [IX_OptionMarketSignalSnapshot_base_snapshot]
        ON [dbo].[OptionMarketSignalSnapshot] ([baseSymbol], [snapshotAt]);
END;
