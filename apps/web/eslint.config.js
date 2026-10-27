import angular from "angular-eslint";
import typescriptEslint from "typescript-eslint";

export default [
  ...angular.configs.tsRecommended.map((config) => ({ ...config, files: ["**/*.ts"] })),
  ...angular.configs.templateRecommended.map((config) => ({ ...config, files: ["**/*.html"] })),
  {
    files: ["**/*.ts"],
    processor: angular.processInlineTemplates,
    plugins: { "@typescript-eslint": typescriptEslint.plugin },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-console": ["warn", { allow: ["error"] }]
    }
  }
];
