/**
 * lint-staged 配置：只处理本次提交中「已暂存」的文件。
 *
 * 执行入口：.husky/pre-commit -> pnpm exec lint-staged
 * lint-staged 会把任务自动修复后的结果重新 git add 回暂存区；
 * 若某条命令以非 0 退出，本次提交会被中止。
 *
 * 任务顺序是有意为之：先 eslint --fix 修语义问题，再 prettier --write 定格式，
 * 保证「格式的最终决定权在 Prettier」，与 pnpm format 的行为保持一致。
 */
export default {
  // 源码：ESLint 修语义 -> Prettier 定格式
  '*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}': ['eslint --fix', 'prettier --write'],
  // Markdown：只跑 ESLint（.prettierignore 里排除了 *.md，Prettier 不碰它）
  '*.md': ['eslint --fix'],
  // 纯数据与样式文件：ESLint 不管这些，只交给 Prettier
  '*.{json,jsonc,css,html,yml,yaml}': ['prettier --write'],
};
