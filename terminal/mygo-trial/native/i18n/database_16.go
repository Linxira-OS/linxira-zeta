// Copyright 2026, Linxira OS contributors.
// SPDX-License-Identifier: Apache-2.0

package i18n

// Database block keys. The Database view is a read-only SQLite explorer; the
// catalog carries the same keys in English and zh-CN.
const (
	BlockDatabase Key = "block.database"

	DatabaseTitle               Key = "database16.title"
	DatabaseSubtitle            Key = "database16.subtitle"
	DatabaseFilePath            Key = "database16.filePath"
	DatabaseFilePathPlaceholder Key = "database16.filePathPlaceholder"
	DatabaseBrowse              Key = "database16.browse"
	DatabaseOpen                Key = "database16.open"
	DatabaseFileFilter          Key = "database16.fileFilter"
	DatabaseReadOnly            Key = "database16.readOnly"
	DatabaseReadOnlyHint        Key = "database16.readOnlyHint"
	DatabaseQueryLabel          Key = "database16.queryLabel"
	DatabaseQueryPlaceholder    Key = "database16.queryPlaceholder"
	DatabaseRun                 Key = "database16.run"
	DatabaseTables              Key = "database16.tables"
	DatabaseNoTables            Key = "database16.noTables"
	DatabaseTableKind           Key = "database16.tableKind"
	DatabaseViewKind            Key = "database16.viewKind"
	DatabaseNoFileTitle         Key = "database16.noFileTitle"
	DatabaseNoFileHint          Key = "database16.noFileHint"
	DatabaseNoResults           Key = "database16.noResults"
	DatabaseLoading             Key = "database16.loading"
	DatabaseMissingTitle        Key = "database16.missingTitle"
	DatabaseMissingHint         Key = "database16.missingHint"
	DatabaseErrorTitle          Key = "database16.errorTitle"
	DatabaseQueryEmpty          Key = "database16.queryEmpty"
	DatabaseQueryMultiple       Key = "database16.queryMultiple"
	DatabaseQueryUnsupported    Key = "database16.queryUnsupported"
	DatabaseQueryPragmaWrite    Key = "database16.queryPragmaWrite"
	DatabaseQueryUnsafeFormat   Key = "database16.queryUnsafeFormat"
	DatabaseQueryExplainTarget  Key = "database16.queryExplainTarget"
	DatabaseQueryTooLarge       Key = "database16.queryTooLarge"
	DatabaseQueryRejected       Key = "database16.queryRejected"
	DatabaseStatusFormat        Key = "database16.statusFormat"
	DatabaseTablesViewsFormat   Key = "database16.tablesViewsFormat"
	DatabaseTablesFormat        Key = "database16.tablesFormat"
	DatabaseTruncated           Key = "database16.truncated"
	DatabaseTimeout             Key = "database16.timeout"
	DatabasePathError           Key = "database16.pathError"
	DatabaseOpenFailedFormat    Key = "database16.openFailedFormat"
	DatabaseQueryFailedFormat   Key = "database16.queryFailedFormat"
	DatabaseQueryTable          Key = "database16.queryTable"
	DatabaseCopyName            Key = "database16.copyName"
	DatabaseCopyCell            Key = "database16.copyCell"
	DatabaseColumnFormat        Key = "database16.columnFormat"
	DatabaseExecFailed          Key = "database16.execFailed"
)

func init() {
	register := func(locale string, entries map[Key]string) {
		if catalog[locale] == nil {
			catalog[locale] = map[Key]string{}
		}
		for key, text := range entries {
			catalog[locale][key] = text
		}
	}
	register(LocaleEnglish, map[Key]string{
		BlockDatabase: "Database",

		DatabaseTitle:               "Database",
		DatabaseSubtitle:            "Read-only SQLite explorer",
		DatabaseFilePath:            "Database file",
		DatabaseFilePathPlaceholder: "/path/to/database.db",
		DatabaseBrowse:              "Browse…",
		DatabaseOpen:                "Open",
		DatabaseFileFilter:          "SQLite databases",
		DatabaseReadOnly:            "Read-only",
		DatabaseReadOnlyHint:        "SELECT, PRAGMA and EXPLAIN only · 5 s timeout",
		DatabaseQueryLabel:          "SQL query",
		DatabaseQueryPlaceholder:    "SELECT * FROM table LIMIT 100;",
		DatabaseRun:                 "Run",
		DatabaseTables:              "Tables & views",
		DatabaseNoTables:            "No tables or views",
		DatabaseTableKind:           "table",
		DatabaseViewKind:            "view",
		DatabaseNoFileTitle:         "Open a SQLite database",
		DatabaseNoFileHint:          "Choose a local .db or .sqlite file. The connection stays read-only.",
		DatabaseNoResults:           "Run a read-only query or pick a table to see rows.",
		DatabaseLoading:             "Reading database…",
		DatabaseMissingTitle:        "sqlite3 is not available",
		DatabaseMissingHint:         "Install SQLite 3 and make sure sqlite3 is on PATH, then reopen the database.",
		DatabaseErrorTitle:          "Database error",
		DatabaseQueryEmpty:          "Enter a SQL query.",
		DatabaseQueryMultiple:       "Only one SQL statement is allowed.",
		DatabaseQueryUnsupported:    "Only read-only SELECT, PRAGMA and EXPLAIN statements are allowed.",
		DatabaseQueryPragmaWrite:    "That PRAGMA is not on the read-only allowlist.",
		DatabaseQueryUnsafeFormat:   "%s() may read or write files and is not allowed.",
		DatabaseQueryExplainTarget:  "EXPLAIN must wrap a SELECT or PRAGMA statement.",
		DatabaseQueryTooLarge:       "The query is too large (64 KB limit).",
		DatabaseQueryRejected:       "The query is not read-only.",
		DatabaseStatusFormat:        "%d rows · %s · %s",
		DatabaseTablesViewsFormat:   "%d tables · %d views",
		DatabaseTablesFormat:        "%d tables",
		DatabaseTruncated:           "Result truncated by the row, byte or time limit.",
		DatabaseTimeout:             "The query timed out after 5 seconds.",
		DatabasePathError:           "The database path must name an existing regular file.",
		DatabaseOpenFailedFormat:    "Could not open the database: %s",
		DatabaseQueryFailedFormat:   "Query failed: %s",
		DatabaseQueryTable:          "Query this table",
		DatabaseCopyName:            "Copy name",
		DatabaseCopyCell:            "Copy cell",
		DatabaseColumnFormat:        "Column %d",
		DatabaseExecFailed:          "sqlite3 exited with an error.",
	})
	register(LocaleChinese, map[Key]string{
		BlockDatabase: "数据库",

		DatabaseTitle:               "数据库",
		DatabaseSubtitle:            "只读 SQLite 浏览器",
		DatabaseFilePath:            "数据库文件",
		DatabaseFilePathPlaceholder: "/路径/到/数据库.db",
		DatabaseBrowse:              "浏览…",
		DatabaseOpen:                "打开",
		DatabaseFileFilter:          "SQLite 数据库",
		DatabaseReadOnly:            "只读",
		DatabaseReadOnlyHint:        "仅支持 SELECT、PRAGMA 与 EXPLAIN · 5 秒超时",
		DatabaseQueryLabel:          "SQL 查询",
		DatabaseQueryPlaceholder:    "SELECT * FROM 表 LIMIT 100;",
		DatabaseRun:                 "运行",
		DatabaseTables:              "表与视图",
		DatabaseNoTables:            "没有表或视图",
		DatabaseTableKind:           "表",
		DatabaseViewKind:            "视图",
		DatabaseNoFileTitle:         "打开 SQLite 数据库",
		DatabaseNoFileHint:          "选择本地 .db 或 .sqlite 文件。连接始终为只读。",
		DatabaseNoResults:           "运行只读查询或选择数据表以查看行。",
		DatabaseLoading:             "正在读取数据库…",
		DatabaseMissingTitle:        "sqlite3 不可用",
		DatabaseMissingHint:         "请安装 SQLite 3 并确保 sqlite3 位于 PATH 中，然后重新打开数据库。",
		DatabaseErrorTitle:          "数据库错误",
		DatabaseQueryEmpty:          "请输入 SQL 查询。",
		DatabaseQueryMultiple:       "只允许一条 SQL 语句。",
		DatabaseQueryUnsupported:    "仅允许只读的 SELECT、PRAGMA 与 EXPLAIN 语句。",
		DatabaseQueryPragmaWrite:    "该 PRAGMA 不在只读白名单中。",
		DatabaseQueryUnsafeFormat:   "%s() 可能读写文件，不允许执行。",
		DatabaseQueryExplainTarget:  "EXPLAIN 只能用于 SELECT 或 PRAGMA 语句。",
		DatabaseQueryTooLarge:       "查询过大（上限 64 KB）。",
		DatabaseQueryRejected:       "该查询不是只读的。",
		DatabaseStatusFormat:        "%d 行 · %s · %s",
		DatabaseTablesViewsFormat:   "%d 个表 · %d 个视图",
		DatabaseTablesFormat:        "%d 个表",
		DatabaseTruncated:           "结果已按行数、字节数或时间限制截断。",
		DatabaseTimeout:             "查询在 5 秒后超时。",
		DatabasePathError:           "数据库路径必须指向现有的普通文件。",
		DatabaseOpenFailedFormat:    "无法打开数据库：%s",
		DatabaseQueryFailedFormat:   "查询失败：%s",
		DatabaseQueryTable:          "查询此表",
		DatabaseCopyName:            "复制名称",
		DatabaseCopyCell:            "复制单元格",
		DatabaseColumnFormat:        "列 %d",
		DatabaseExecFailed:          "sqlite3 异常退出。",
	})
}
