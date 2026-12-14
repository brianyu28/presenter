module.exports = {
  preset: "ts-jest",
  testEnvironment: "jsdom",
  transform: {
    // The editor is checked with its own settings, which allow newer JavaScript
    "/packages/presenter-editor/.+\\.ts$": [
      "ts-jest",
      {
        tsconfig: "<rootDir>/packages/presenter-editor/tsconfig.json",
        diagnostics: { ignoreCodes: ["TS151001"] },
      },
    ],
    "^.+\\.[jt]s$": ["ts-jest", { diagnostics: { ignoreCodes: ["TS151001"] } }],
  },
  moduleNameMapper: { "^three$": "<rootDir>/node_modules/three/build/three.module.js" },
  transformIgnorePatterns: ["/node_modules/(?!(.pnpm|d3-ease|three)/)"],
  collectCoverageFrom: ["src/**/*.{js,ts}"],
  coverageReporters: ["text"],
};
