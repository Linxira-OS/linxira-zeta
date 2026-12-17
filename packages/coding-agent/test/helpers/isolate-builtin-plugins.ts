import path from "node:path";

// Point the built-in plugin catalog at a nonexistent path for the whole test
// process. Chunked CI runs load many test files into one process; without this,
// any suite that lists marketplaces or reads plugin state would see the real
// `plugins/examples` tree next to this package, leaking `example-panel@builtin`
// into temp plugin roots and an extra entry into `listAvailablePlugins()`
// expectations of unrelated suites.
process.env.ZETA_BUILTIN_PLUGINS_DIR = path.join(path.dirname(process.execPath), "__zeta_test_no_builtin_plugins__");
// Bundle/binary builds define these; a source run must never inherit them, or
// the embedded payload would shadow a fixture a test pointed the catalog at.
delete process.env.ZETA_BUILTIN_PLUGINS_EMBED;
delete process.env.ZETA_BUILTIN_PLUGINS_SOURCES_EMBED;
delete process.env.ZETA_BUILTIN_PLUGINS_SEED_DIR;
