const privateIpv4 = /^(?:10(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;

module.exports = ({ config }) => {
  const qaBuild = process.env.PMS_IOS_VARIANT === 'qa';
  const easProjectId = process.env.PMS_EXPO_PROJECT_ID?.trim() || config.extra?.eas?.projectId;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();
  const qaHttpOrigin = qaBuild ? process.env.EXPO_PUBLIC_PMS_QA_HTTP_ORIGIN?.trim() : undefined;
  const baseUrlRaw = (process.env.EXPO_PUBLIC_API_BASE_URL || process.env.EXPO_PUBLIC_SCM_URL || qaHttpOrigin || '').trim();
  const allowLanHttp = process.env.EXPO_PUBLIC_ALLOW_LAN_HTTP === '1' || process.env.EXPO_PUBLIC_SCM_IOS_LAN_HTTP === '1';
  const allowedInsecureHttpHosts = new Set(
    (process.env.EXPO_PUBLIC_ALLOW_INSECURE_HTTP_HOSTS || '')
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
  const backendUrl = baseUrlRaw && (allowLanHttp || qaHttpOrigin) ? new URL(baseUrlRaw) : null;

  let nextIos = { ...config.ios };
  if (backendUrl && (allowLanHttp || backendUrl.protocol === 'http:')) {
    const qaLoopback = qaBuild && backendUrl.hostname === '127.0.0.1';
    const qaServer = backendUrl.origin === qaHttpOrigin;
    const explicitHttpHost = allowLanHttp && allowedInsecureHttpHosts.has(backendUrl.hostname.toLowerCase());
    const lanServer = allowLanHttp && (privateIpv4.test(backendUrl.hostname) || qaLoopback || explicitHttpHost);
    if (backendUrl.protocol !== 'http:' || !(lanServer || qaServer) || backendUrl.username || backendUrl.password || backendUrl.search || backendUrl.hash) {
      throw new Error('HTTP requires a private IPv4 URL, an approved iOS QA origin, or an explicit host in EXPO_PUBLIC_ALLOW_INSECURE_HTTP_HOSTS');
    }
    nextIos = {
      ...nextIos,
      infoPlist: {
        ...nextIos.infoPlist,
        NSAppTransportSecurity: {
          NSAllowsLocalNetworking: !qaServer,
          NSExceptionDomains: {
            [backendUrl.hostname]: { NSExceptionAllowsInsecureHTTPLoads: true },
          },
        },
        NSLocalNetworkUsageDescription: 'PMS connects to your SCM server on the local network.',
        UIFileSharingEnabled: true,
        LSSupportsOpeningDocumentsInPlace: true,
      },
    };
  }

  if (qaBuild) {
    nextIos = {
      ...nextIos,
      bundleIdentifier: 'com.velox.scm.mobile.qa',
      infoPlist: {
        ...nextIos.infoPlist,
        CFBundleDisplayName: 'PMS QA',
        UIFileSharingEnabled: true,
        LSSupportsOpeningDocumentsInPlace: true,
      },
    };
  }

  return {
    ...config,
    ...(qaBuild ? { scheme: 'pms-qa' } : {}),
    ios: nextIos,
    ...(googleServicesFile ? { android: { ...config.android, googleServicesFile } } : {}),
    ...(easProjectId ? { extra: { ...config.extra, eas: { ...config.extra?.eas, projectId: easProjectId } } } : {}),
  };
};
