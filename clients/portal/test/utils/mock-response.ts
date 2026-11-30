type ResponseStub = Pick<Partial<Response>, 'ok' | 'status' | 'json' | 'text' | 'clone'>;

export function mockResponse({
  ok = false,
  status = ok ? 200 : 500,
  json,
  text,
  clone,
}: ResponseStub = {}): Response {
  const response = new Response(null, { status });
  if (json) {
    response.json = json;
  }
  if (text) {
    response.text = text;
  }
  if (clone) {
    response.clone = clone;
  }
  return response;
}
