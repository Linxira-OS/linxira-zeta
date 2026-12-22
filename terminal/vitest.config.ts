// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.
import { UserConfig, defineConfig, mergeConfig } from "vitest/config";
import electronViteConfig from "./electron.vite.config";

// The TSP SDK contract test (frontend/app/view/term/tsp/sdk-contract.test.ts) loads sources from
// outside the project root. Vite refuses that under server.fs.strict, so relax it only when the
// test is opted in with TSP_SDK_DIR.
const sdkContract = process.env.TSP_SDK_DIR ? { server: { fs: { strict: false } } } : {};

export default mergeConfig(
    electronViteConfig.renderer as UserConfig,
    defineConfig({
        ...sdkContract,
        test: {
            reporters: ["verbose", "junit"],
            outputFile: {
                junit: "test-results.xml",
            },
            coverage: {
                provider: "istanbul",
                reporter: ["lcov"],
                reportsDirectory: "./coverage",
            },
            typecheck: {
                tsconfig: "tsconfig.json",
            },
        },
    })
);
