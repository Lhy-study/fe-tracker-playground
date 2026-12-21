export interface Env {
  DB: D1Database;
  /** GitHub 仓库，形如 owner/repo，用于从 Release 归档拉取 sourcemap 还原源码 */
  GITHUB_REPO?: string;
  /** GitHub 访问令牌（私有仓库需要），经 wrangler secret 注入 */
  GITHUB_TOKEN?: string;
}

export enum METHOD {
  POST = "POST",
  GET = "GET",
  // 后续可以添加其他方法，如 PUT、DELETE 等
}


type DefaultBody = any;

export interface RouteContext<Body = DefaultBody> {
  request: Request;
  env: Env;
  executionCtx: ExecutionContext;
  url: URL;
  params: Record<string, string>;
  /** 已解析的 JSON 对象；Content-Type 不是 application/json 时为 undefined */
  body: Body;
}

export type RouteHandler<Body = DefaultBody> = (context: RouteContext<Body>) => Response | Promise<Response>;

export interface RouteRef {
  method: METHOD;
  path: string;
  handler: RouteHandler<DefaultBody>;
}
