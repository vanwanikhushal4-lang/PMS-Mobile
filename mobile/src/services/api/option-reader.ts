import { asRecord } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { ApiRequestOptions, HttpClient } from './axios-client.ts';

type OptionRequest = Pick<ApiRequestOptions, 'method' | 'query' | 'body' | 'signal' | 'token'>;

// These endpoints only read choices, including the option endpoints that accept POST bodies.
export function unwrapEnvelope(data: unknown): unknown {
  const record = asRecord(data);
  if (record?.success === false) throw new AuthError('bad-response');
  const wrapped = record && ('data' in record) && Object.keys(record).every((key) =>
    ['data', 'success', 'status', 'message', 'code'].includes(key));
  return wrapped ? record.data : data;
}

export async function readOptionPayload(http: HttpClient, path: string, options: OptionRequest) {
  const request = async () => {
    const { status, data } = await http.request(path, { ...options, timeoutMs: 4500 });
    if (status === 404 || status === 405) throw new AuthError('not-found');
    if (status >= 400) throw new AuthError(status >= 500 ? 'unavailable' : 'bad-response');
    const payload = unwrapEnvelope(data);
    if (!Array.isArray(payload) && !asRecord(payload)) throw new AuthError('bad-response');
    return payload;
  };
  try {
    return await request();
  } catch (error) {
    if (options.signal?.aborted || !(error instanceof AuthError)
      || (error.code !== 'transport' && error.code !== 'unavailable')) throw error;
    return request();
  }
}
