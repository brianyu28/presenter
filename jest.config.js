const moduleNameMapper = { "^three$": "<rootDir>/node_modules/three/build/three.module.js" };
const packageModuleNameMapper = {
  ...moduleNameMapper,
  "^presenter$": "<rootDir>/src/index.ts",
};
const transformIgnorePatterns = ["/node_modules/(?!(.pnpm|d3-ease|marked|three)/)"];
const diagnostics = { ignoreCodes: ["TS151001"] };

module.exports = {
  // ts-jest only uses one TypeScript configuration for each project
  projects: [
    {
      displayName: "presenter",
      testEnvironment: "jsdom",
      roots: ["<rootDir>/src"],
      transform: { "^.+\\.[jt]s$": ["ts-jest", { diagnostics }] },
      moduleNameMapper,
      transformIgnorePatterns,
    },
    {
      // The editor is checked with its own settings, which allow newer JavaScript
      displayName: "presenter-editor",
      testEnvironment: "jsdom",
      roots: ["<rootDir>/packages/presenter-editor/src"],
      transform: {
        "^.+\\.[jt]s$": [
          "ts-jest",
          { tsconfig: "<rootDir>/packages/presenter-editor/tsconfig.json", diagnostics },
        ],
      },
      moduleNameMapper: packageModuleNameMapper,
      transformIgnorePatterns,
    },
    {
      displayName: "presenter-code",
      testEnvironment: "jsdom",
      roots: ["<rootDir>/packages/presenter-code/src"],
      transform: {
        "^.+\\.m?[jt]s$": [
          "ts-jest",
          { tsconfig: "<rootDir>/packages/presenter-code/tsconfig.json", diagnostics },
        ],
      },
      moduleNameMapper: packageModuleNameMapper,
      transformIgnorePatterns,
    },
  ],
  collectCoverageFrom: ["src/**/*.{js,ts}"],
  coverageReporters: ["text"],
};
