const privateIpv4 = /^(?:10(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;

module.exports = ({ config }) => {
  if (process.env.PMS_IOS_VARIANT !== 'qa') return config;

  const transport = { NSAllowsLocalNetworking: true };
  const localAccess = {};
  if (process.env.EXPO_PUBLIC_SCM_IOS_LAN_HTTP === '1') {
    const url = new URL(process.env.EXPO_PUBLIC_SCM_IOS_AUTH_URL ?? '');
    if (url.protocol !== 'http:' || !privateIpv4.test(url.hostname) || url.username || url.password || url.search || url.hash
        || !url.pathname.replace(/\/+$/, '').endsWith('/api/mobile/auth')) {
      throw new Error('PMS QA LAN login requires a private IPv4 HTTP URL ending in /api/mobile/auth/');
    }
    transport.NSExceptionDomains = { [url.hostname]: { NSExceptionAllowsInsecureHTTPLoads: true } };
    localAccess.NSLocalNetworkUsageDescription = 'PMS connects to your SCM server on the local network.';
  }

  return {
    ...config,
    scheme: 'pms-qa',
    ios: {
      ...config.ios,
      bundleIdentifier: 'com.velox.scm.mobile.qa',
      infoPlist: {
        ...config.ios?.infoPlist,
        CFBundleDisplayName: 'PMS QA',
        NSAppTransportSecurity: transport,
        ...localAccess,
        UIFileSharingEnabled: true,
        LSSupportsOpeningDocumentsInPlace: true,
      },
    },
  };
};
