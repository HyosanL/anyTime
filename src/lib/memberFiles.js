// The member file service authenticates every request. Only these routes use
// the platform transport, leaving Firebase and normal web requests untouched.
export async function memberFile(path, options, request) {
  if (!request) return fetch(path, options);
  const route = path.split('?')[0];
  const method = options.method || 'GET';
  const allowed = method === 'GET' ? ['/api/board-image', '/api/exam-download']
    : method === 'POST' ? ['/api/board-upload', '/api/exam-upload'] : [];
  if (!allowed.includes(route) || !/^Bearer \S+$/.test(options.headers?.Authorization || '')) {
    throw new Error('회원 인증을 확인해 주세요.');
  }
  const headers = { Authorization: options.headers.Authorization, 'Cache-Control': 'no-store' };
  const upload = method === 'POST';
  const config = {
    method, url: 'https://anytime.rokafa.app' + path, headers,
    disableRedirects: true, connectTimeout: 15000, readTimeout: 90000,
    responseType: upload ? 'json' : 'blob',
  };
  if (upload) {
    // Let the browser encode filenames, boundaries and binary form fields together.
    const body = new Response(options.body);
    headers['Content-Type'] = body.headers.get('Content-Type');
    const bytes = new Uint8Array(await body.arrayBuffer());
    if (bytes.length > 26 * 1024 * 1024) return new Response(null, { status: 413 });
    config.dataType = 'file';
    if (bytes.toBase64) config.data = bytes.toBase64();
    else {
      const chunks = [];
      for (let i = 0; i < bytes.length; i += 24576) {
        chunks.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
      }
      config.data = chunks.join('');
    }
  }
  const { status, data, headers: result } = await request(config);
  if (status !== 200 && status !== 201) return new Response(null, { status });
  if (upload) return Response.json(typeof data === 'string' ? JSON.parse(data) : data, { status });
  const mime = new Headers(result).get('content-type') || 'application/octet-stream';
  const raw = String(data).replace(/\s/g, '');
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(raw) : Uint8Array.from(atob(raw), c => c.charCodeAt(0));
  return new Response(bytes, { status, headers: { 'Content-Type': mime } });
}
