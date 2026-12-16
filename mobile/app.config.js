const { AndroidConfig, withAndroidManifest } = require('@expo/config-plugins');

const privateIpv4 = /^(?:10(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;

function withLanCleartextTraffic(config) {
  return withAndroidManifest(config, (manifestConfig) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(manifestConfig.modResults);
    app.$['android:usesCleartextTraffic'] = 'true';
    return manifestConfig;
  });
}

module.exports = ({ config }) => {
  const baseUrlRaw = (process.env.EXPO_PUBLIC_API_BASE_URL || process.env.EXPO_PUBLIC_SCM_URL || '').trim();
  const allowLanHttp = process.env.EXPO_PUBLIC_ALLOW_LAN_HTTP === '1' || process.env.EXPO_PUBLIC_SCM_IOS_LAN_HTTP === '1';
  const allowedInsecureHttpHosts = new Set(
    (process.env.EXPO_PUBLIC_ALLOW_INSECURE_HTTP_HOSTS || '')
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );

  let nextIos = { ...config.ios };
  if (allowLanHttp && baseUrlRaw) {
    const url = new URL(baseUrlRaw);
    const isAllowedHttp = url.protocol === 'http:' && (privateIpv4.test(url.hostname) || allowedInsecureHttpHosts.has(url.hostname.toLowerCase()));
    if (!isAllowedHttp || url.username || url.password || url.search || url.hash) {
      throw new Error('LAN HTTP requires a private IPv4 HTTP URL in EXPO_PUBLIC_API_BASE_URL (or an explicit host in EXPO_PUBLIC_ALLOW_INSECURE_HTTP_HOSTS)');
    }
    nextIos = {
      ...nextIos,
      infoPlist: {
        ...nextIos.infoPlist,
        NSAppTransportSecurity: {
          NSAllowsLocalNetworking: true,
          NSExceptionDomains: {
            [url.hostname]: { NSExceptionAllowsInsecureHTTPLoads: true },
          },
        },
        NSLocalNetworkUsageDescription: 'PMS connects to your SCM server on the local network.',
        UIFileSharingEnabled: true,
        LSSupportsOpeningDocumentsInPlace: true,
      },
    };
  }

  if (process.env.PMS_IOS_VARIANT === 'qa') {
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

  const basePlugins = Array.isArray(config.plugins) ? config.plugins : [];
  const nextConfig = {
    ...config,
    ...(process.env.PMS_IOS_VARIANT === 'qa' ? { scheme: 'pms-qa' } : {}),
    ios: nextIos,
  };
  return allowLanHttp && baseUrlRaw ? withLanCleartextTraffic({ ...nextConfig, plugins: basePlugins }) : nextConfig;
};
