/**
 * commitlint 配置：校验 git commit message 的格式。
 *
 * 执行入口：.husky/commit-msg -> pnpm exec commitlint --edit "$1"
 * 不合规时 commitlint 以非 0 退出码结束，husky 用 `sh -e` 执行 hook，
 * 因此本次 git commit 会被直接中止（提交信息不会写进历史）。
 *
 * 提交格式：<type>(<scope>): <subject>
 *   - type 必填，取值见 rules 里的 type-enum
 *   - scope 可省略，例如 desktop / main / renderer
 *   - subject 必填，结尾不能带句号
 *   例：feat(desktop): 新增主题切换
 *       fix: 修复计数器重置后状态不同步
 */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // 放宽 subject 的大小写限制。
    // config-conventional 默认是 never: ['sentence-case','start-case','pascal-case','upper-case']，
    // 也就是禁止首字母大写——「feat: Add login」这种写法会被拒，很多人会误以为是 bug。
    // 这里只保留禁止全大写和 PascalCase，避免整句吼叫，同时放行正常的英文首字母大写。
    // 纯中文 subject 不受大小写规则影响，本来就通过。
    'subject-case': [2, 'never', ['pascal-case', 'upper-case']],
  },
};
