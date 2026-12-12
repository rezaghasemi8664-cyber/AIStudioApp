IF COL_LENGTH(N'dbo.ScalpingSnapshotHistory', N'tradedVolume') IS NULL
  ALTER TABLE dbo.ScalpingSnapshotHistory ADD tradedVolume FLOAT NULL;
IF COL_LENGTH(N'dbo.ScalpingSnapshotHistory', N'bestSellPrice') IS NULL
  ALTER TABLE dbo.ScalpingSnapshotHistory ADD bestSellPrice FLOAT NULL;
IF COL_LENGTH(N'dbo.ScalpingSnapshotHistory', N'bestSellVolume') IS NULL
  ALTER TABLE dbo.ScalpingSnapshotHistory ADD bestSellVolume FLOAT NULL;
IF COL_LENGTH(N'dbo.ScalpingSnapshotHistory', N'bestBuyPrice') IS NULL
  ALTER TABLE dbo.ScalpingSnapshotHistory ADD bestBuyPrice FLOAT NULL;
IF COL_LENGTH(N'dbo.ScalpingSnapshotHistory', N'bestBuyVolume') IS NULL
  ALTER TABLE dbo.ScalpingSnapshotHistory ADD bestBuyVolume FLOAT NULL;
