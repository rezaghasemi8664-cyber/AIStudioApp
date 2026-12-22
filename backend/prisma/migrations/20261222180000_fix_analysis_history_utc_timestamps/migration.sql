/*
  AnalysisHistory.createdAt was defaulted with SYSDATETIME(), which stores
  the server's Tehran wall-clock time in a timezone-less SQL datetime column.
  Prisma serializes that value as UTC, making the UI display it 03:30 ahead.
  Convert existing Tehran-local values to UTC and use a UTC default going forward.
*/
SET XACT_ABORT ON;
BEGIN TRANSACTION;

DECLARE @DefaultConstraint sysname;
DECLARE @DropConstraintSql nvarchar(max);

SELECT @DefaultConstraint = dc.name
FROM sys.default_constraints AS dc
INNER JOIN sys.columns AS c
  ON c.object_id = dc.parent_object_id
 AND c.column_id = dc.parent_column_id
WHERE dc.parent_object_id = OBJECT_ID(N'dbo.AnalysisHistory')
  AND c.name = N'createdAt';

IF @DefaultConstraint IS NOT NULL
BEGIN
  SET @DropConstraintSql =
    N'ALTER TABLE [dbo].[AnalysisHistory] DROP CONSTRAINT ' + QUOTENAME(@DefaultConstraint);
  EXEC sys.sp_executesql @DropConstraintSql;
END;

UPDATE [dbo].[AnalysisHistory]
SET [createdAt] = CAST(([createdAt] AT TIME ZONE 'Iran Standard Time') AT TIME ZONE 'UTC' AS datetime2(7))
WHERE [createdAt] IS NOT NULL;

ALTER TABLE [dbo].[AnalysisHistory]
ADD CONSTRAINT [DF_AnalysisHistory_createdAt_UTC]
DEFAULT (SYSUTCDATETIME()) FOR [createdAt];

COMMIT TRANSACTION;
