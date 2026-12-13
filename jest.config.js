module.exports = {
  preset: "ts-jest",
  testEnvironment: "jsdom",
  transform: {
    "^.+\\.[jt]s$": ["ts-jest", { diagnostics: { ignoreCodes: ["TS151001"] } }],
  },
  moduleNameMapper: { "^three$": "<rootDir>/node_modules/three/build/three.module.js" },
  transformIgnorePatterns: ["/node_modules/(?!(.pnpm|d3-ease|three)/)"],
  collectCoverageFrom: ["src/**/*.{js,ts}"],
  coverageReporters: ["text"],
};
