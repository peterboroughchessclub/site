import { handle, type Env } from './service';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (error) {
      console.error(error);
      return Response.json({ message: 'Something went wrong' }, { status: 500 });
    }
  },
};
