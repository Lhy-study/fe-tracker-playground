import type { RouteHandler } from '../types';

interface MockBody {
  success: boolean;
  duration?: number;
}

/** 其他接口返回 */
export const mockHandler: RouteHandler<MockBody> = async ({ body }) => {
  const { success, duration = 0 } = body;

  await new Promise((resolve) => setTimeout(resolve, duration));

  if (success) {
    return new Response(
      JSON.stringify({
        message: 'success',
        code: 200,
      }),
    );
  } else {
    return new Response(
      JSON.stringify({
        message: '携带参数错误',
        code: 400,
      }),
      { status: 400 },
    );
  }
};
