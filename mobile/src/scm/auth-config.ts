import Constants, { ExecutionEnvironment } from 'expo-constants';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { createAuthClient, resolveAuthConfig, resolveIosAuthConfig, type AuthConfig } from './auth-api';
import { preview } from './frontend-preview';

export const frontendPreview = Platform.OS === 'web' && __DEV__ && process.env.EXPO_PUBLIC_SCM_FRONTEND_PREVIEW === '1';
const standaloneQA = Platform.OS === 'ios' && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
  && Constants.expoConfig?.ios?.bundleIdentifier === 'com.velox.scm.mobile.qa';
const allowFixture = (__DEV__ || standaloneQA) && process.env.EXPO_PUBLIC_SCM_FIXTURE === '1';
const allowLanHttp = standaloneQA && process.env.EXPO_PUBLIC_SCM_IOS_LAN_HTTP === '1';
const iosAuthUrl = Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_SCM_IOS_AUTH_URL : undefined;
export const authConfig: AuthConfig | null = frontendPreview
  ? { url: new URL('https://frontend-preview.invalid/mobile/v1/auth/'), fixture: true }
  : iosAuthUrl !== undefined ? resolveIosAuthConfig(iosAuthUrl, allowFixture, allowLanHttp)
    : resolveAuthConfig(process.env.EXPO_PUBLIC_SCM_AUTH_URL, allowFixture,
      Platform.OS === 'ios' && process.env.EXPO_PUBLIC_SCM_SHARED_LOGIN === '1');
export const authClient = authConfig ? createAuthClient(authConfig, frontendPreview ? preview.request : fetch) : null;
