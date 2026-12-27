import { answer, coconut } from '../app.js';

export default async (request, context) => {
  const response = await answer(coconut().listener, request, context.ip);
  // Icon giống nhau với mọi người: để CDN giữ, khỏi hỏi Discord lại cho từng khách.
  if (new URL(request.url).pathname.startsWith('/api/icon/') && [302, 404].includes(response.status)) {
    response.headers.set('Netlify-CDN-Cache-Control', 'public, durable, max-age=604800');
  }
  return response;
};

export const config = {
  path: ['/api/*', '/login', '/callback'],
  excludedPath: '/api/games',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
