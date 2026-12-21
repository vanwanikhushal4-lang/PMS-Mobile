import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { AuthError } from '../../domain/errors.ts';
import {
  buildAdminUserPayload,
  buildDirectoryUserPayload,
  decodeCreatedUser,
  type CreatedUser,
  type CreateUserDraft,
} from '../../domain/users/create-user-contract.ts';
import type { HttpClient } from './axios-client.ts';

export function createUsersService(http: HttpClient) {
  async function submitUser(
    path: string,
    body: object,
    grant: Grant,
    draft: CreateUserDraft,
    signal?: AbortSignal,
  ): Promise<CreatedUser> {
    const { status, data } = await http.request(path, {
      method: 'POST',
      body,
      signal,
      token: grant.sessionToken,
    });
    if (status === 400 || status === 422) throw new AuthError('invalid-user');
    if (status === 404) throw new AuthError('not-found');
    if (status === 409) throw new AuthError('user-conflict');
    if (status >= 400) throw new AuthError('unavailable');
    const created = decodeCreatedUser(data, draft);
    if (!created) throw new AuthError('bad-response');
    return created;
  }

  return {
    createAdminUser(grant: Grant, draft: CreateUserDraft, signal?: AbortSignal) {
      return submitUser(ENDPOINTS.admin.users, buildAdminUserPayload(draft), grant, draft, signal);
    },
    createDirectoryUser(grant: Grant, draft: CreateUserDraft, signal?: AbortSignal) {
      return submitUser(ENDPOINTS.users.root, buildDirectoryUserPayload(draft), grant, draft, signal);
    },
  };
}
