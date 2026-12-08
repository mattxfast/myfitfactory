import globals from "globals";

const correctness = {
  "no-dupe-args": "error",
  "no-dupe-keys": "error",
  "no-duplicate-case": "error",
  "no-unreachable": "error",
  "no-unsafe-finally": "error",
  "valid-typeof": "error",
};

export default [
  {ignores: ["public/vendor/**", ".wrangler/**"]},
  {
    files: ["src/**/*.js", "tests/**/*.mjs", "scripts/**/*.mjs", "eslint.config.mjs"],
    rules: {...correctness, "no-undef": "error"},
  },
  {
    files: ["src/**/*.js"],
    languageOptions: {globals: {...globals.worker, navigator: "readonly"}},
  },
  {
    files: ["tests/**/*.mjs", "scripts/**/*.mjs", "eslint.config.mjs"],
    languageOptions: {globals: globals.node},
  },
  {
    files: ["public/js/**/*.js", "public/offline.js", "public/sw.js"],
    // Les scripts classiques partagent des globales entre fichiers.
    rules: correctness,
  },
];
