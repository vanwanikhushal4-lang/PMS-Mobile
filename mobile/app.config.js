const privateIpv4 = /^(?:10(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;

module.exports = ({ config }) => {
  const qaBuild = process.env.PMS_IOS_VARIANT === 'qa';
  const baseUrlRaw = (process.env.EXPO_PUBLIC_API_BASE_URL || process.env.EXPO_PUBLIC_SCM_URL || '').trim();
  const allowLanHttp = process.env.EXPO_PUBLIC_ALLOW_LAN_HTTP === '1' || process.env.EXPO_PUBLIC_SCM_IOS_LAN_HTTP === '1';

  let nextIos = { ...config.ios };
  if (allowLanHttp && baseUrlRaw) {
    const url = new URL(baseUrlRaw);
    const qaLoopback = qaBuild && url.hostname === '127.0.0.1';
    if (url.protocol !== 'http:' || !(privateIpv4.test(url.hostname) || qaLoopback) || url.username || url.password || url.search || url.hash) {
      throw new Error('LAN HTTP requires a private IPv4 URL or the iOS QA loopback address in EXPO_PUBLIC_API_BASE_URL');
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
  };
};
