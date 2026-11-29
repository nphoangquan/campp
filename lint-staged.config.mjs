// Runs before every commit (.husky/pre-commit), on the staged files only.
// TypeScript goes through the owning package's ESLint (its own config and plugins), then Prettier
// with the shared root config. Markdown is left alone so docs keep their hand formatting.
// Type-checks and tests are CI's job (.github/workflows/ci.yml); they're too slow for every commit.

const quote = (files) => files.map((f) => JSON.stringify(f)).join(' ');
const eslint = (pkg) => (files) =>
  `node ${pkg}/node_modules/eslint/bin/eslint.js --fix --no-warn-ignored ${quote(files)}`;

export default {
  'client/**/*.{ts,tsx}': [eslint('client'), 'prettier --write'],
  'server/**/*.ts': [eslint('server'), 'prettier --write'],
  '*.{js,mjs,cjs,json,css,yml,yaml,html}': 'prettier --write',
};
