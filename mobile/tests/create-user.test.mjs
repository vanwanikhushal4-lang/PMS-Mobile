import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { canCreateUsers, decodeMobileIdentity } from '../src/domain/auth/capabilities.ts';
import {
  buildAdminUserPayload,
  buildDirectoryUserPayload,
  decodeCreatedUser,
  validateCreateUserDraft,
} from '../src/domain/users/create-user-contract.ts';
import { createApiClient } from '../src/services/api/client.ts';

const baseDraft = {
  username: 'new_user',
  firstName: 'New',
  lastName: 'User',
  email: 'new_user@velox.local',
  password: 'Velox@123',
  confirmPassword: 'Velox@123',
  role: 'Developer',
  company: 'Velox Solutions Pvt. Ltd.',
  department: 'Development',
  designation: 'Developer',
  sidebarScopes: ['Home', 'PMS'],
};

test('canCreateUsers and decodeMobileIdentity grant users.create to Admin and MD only', () => {
  assert.equal(canCreateUsers('Admin'), true);
  assert.equal(canCreateUsers('MD'), true);
  assert.equal(canCreateUsers('Developer'), false);

  const admin = decodeMobileIdentity({ username: 'admin1', companyCode: 'vspl', role: 'Admin', permissions: ['Home', 'PMS'] });
  const md = decodeMobileIdentity({ username: 'md1', companyCode: 'vspl', role: 'MD', permissions: ['Home', 'PMS'] });
  const dev = decodeMobileIdentity({ username: 'dev1', companyCode: 'vspl', role: 'Developer', permissions: ['Home', 'PMS'] });
  assert.equal(admin.capabilities.includes('users.create'), true);
  assert.equal(md.capabilities.includes('users.create'), true);
  assert.equal(dev.capabilities.includes('users.create'), false);
});

test('validateCreateUserDraft and payload builders match both endpoint contracts', () => {
  assert.equal(validateCreateUserDraft(baseDraft, true), '');
  assert.equal(validateCreateUserDraft({ ...baseDraft, department: '' }, true), 'Enter a department.');
  assert.equal(validateCreateUserDraft({ ...baseDraft, sidebarScopes: [] }, true), 'Select at least one sidebar scope.');
  assert.equal(validateCreateUserDraft({ ...baseDraft, department: '', sidebarScopes: [] }, false), '');
  assert.equal(validateCreateUserDraft({ ...baseDraft, email: 'invalid' }, false), 'Enter a valid email address.');
  assert.equal(validateCreateUserDraft({ ...baseDraft, confirmPassword: 'other' }, false), 'Passwords must match.');

  const adminPayload = buildAdminUserPayload(baseDraft);
  assert.equal(adminPayload.roleType, 'Developer');
  assert.equal(adminPayload.confirmPassword, 'Velox@123');
  assert.deepEqual(adminPayload.sidebarScopes, ['Home', 'PMS']);
  assert.equal('role' in adminPayload, false);

  const dirPayload = buildDirectoryUserPayload(baseDraft);
  assert.equal(dirPayload.role, 'Developer');
  assert.equal('roleType' in dirPayload, false);
  assert.equal('confirmPassword' in dirPayload, false);
  assert.equal('sidebarScopes' in dirPayload, false);
});

test('createApiClient calls admin/users and users endpoints and maps conflict/validation/forbidden errors', async () => {
  const seen = [];
  const config = resolveApiConfig('https://scm.test');
  const http = createAxios({
    adapter: async (req) => {
      const body = typeof req.data === 'string' ? JSON.parse(req.data) : req.data;
      seen.push({ method: req.method, url: req.url, body, auth: req.headers?.Authorization });
      if (body.username === 'dup_user') {
        return { status: 409, statusText: 'Conflict', headers: {}, config: req, data: { message: 'Exists' } };
      }
      if (body.username === 'bad_user') {
        return { status: 400, statusText: 'Bad Request', headers: {}, config: req, data: { message: 'Invalid' } };
      }
      if (req.headers?.Authorization === 'Bearer denied') {
        return { status: 403, statusText: 'Forbidden', headers: {}, config: req, data: { message: 'Denied' } };
      }
      return {
        status: 201,
        statusText: 'Created',
        headers: { 'content-type': 'application/json' },
        config: req,
        data: {
          status: 'success',
          data: {
            id: 301,
            username: body.username,
            fullName: `${body.firstName} ${body.lastName}`,
            email: body.email,
            role: body.role ?? body.roleType,
            company: body.company,
          },
        },
      };
    },
  });

  const client = createApiClient(config, http);
  const grant = { sessionToken: 'token-1', expiresAt: Date.now() + 60_000 };

  const adminCreated = await client.createAdminUser(grant, baseDraft);
  assert.equal(adminCreated.id, 301);
  assert.equal(seen[0].url, 'https://scm.test/api/mobile/admin/users');
  assert.equal(seen[0].body.roleType, 'Developer');

  const dirCreated = await client.createDirectoryUser(grant, { ...baseDraft, username: 'new_dev' });
  assert.equal(dirCreated.username, 'new_dev');
  assert.equal(seen[1].url, 'https://scm.test/api/mobile/users');
  assert.equal(seen[1].body.role, 'Developer');

  await assert.rejects(() => client.createAdminUser(grant, { ...baseDraft, username: 'dup_user' }), { code: 'user-conflict' });
  await assert.rejects(() => client.createDirectoryUser(grant, { ...baseDraft, username: 'bad_user' }), { code: 'invalid-user' });
  await assert.rejects(() => client.createAdminUser({ sessionToken: 'denied', expiresAt: grant.expiresAt }, baseDraft), { code: 'forbidden' });

  assert.equal(decodeCreatedUser({ status: 'error' }, baseDraft), null);
});
