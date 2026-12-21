import js from '@eslint/js';
import markdown from '@eslint/markdown';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  // 构建产物与依赖目录不参与 lint（ESLint 默认只忽略 node_modules 和 .git）
  { ignores: ['**/node_modules/**', '**/out/**', '**/dist/**', '**/.wrangler/**'] },
  {
    files: ['**/*.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    plugins: { js },
    extends: ['js/recommended'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  tseslint.configs.recommended,
  // eslint-plugin-react@7 不兼容 ESLint 10：运行时调用了已被移除的 context.getFilename /
  // sourceCode.getAllComments，直接崩溃。换成官方 react-hooks 插件（明确支持 ESLint 10）。
  //
  // 必须用 files 限定范围：react-hooks 的规则（尤其 React Compiler 系列）假设输入是 ESTree AST，
  // 一旦被应用到 .md 这类文件上会抛 "ast.body is not iterable" 并中断整个 lint 流程。
  {
    files: ['**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}'],
    plugins: reactHooks.configs.flat.recommended.plugins,
    rules: reactHooks.configs.flat.recommended.rules,
  },
  {
    files: ['**/*.md'],
    plugins: { markdown },
    language: 'markdown/gfm',
    extends: ['markdown/recommended'],
  },
  // 必须放在最后：关闭所有与 Prettier 冲突的格式规则（quotes / semi / indent / eol-last 等）。
  // 代码风格改为由 Prettier 统一负责（配置见 .prettierrc.json），ESLint 只保留语义类检查。
  // 注意导入的是 'eslint-config-prettier/flat'：主入口仍是旧的 eslintrc 格式，不能直接进 flat config。
  eslintConfigPrettier,
  // 子包覆盖：monitor-sdk 是 patch 框架，内部大量 AnyFn / any[] 是有意为之的
  // 宽泛化签名（见 replace-handler.ts 注释），关闭 no-explicit-any 规则。
  // functions 下用 ** 通配：页面函数文件名可能含 [ ]（如 [[path]].ts），
  // 直接在 glob 里写方括号会被当成字符类，导致覆盖块根本不生效。
  {
    files: [
      'packages/monitor-sdk/**/*.{ts,mts,cts,js,mjs,cjs}',
      'apps/cloudflare-worker/src/types.ts',
      'functions/**/*.{ts,mts,cts}',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
]);
