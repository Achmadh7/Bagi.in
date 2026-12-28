export interface DeviceContext {
  isIos: boolean;
  isSafari: boolean;
  isStandalone: boolean;
  isInAppBrowser: boolean;
}

export function detectDeviceContext(): DeviceContext {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIos: false, isSafari: false, isStandalone: false, isInAppBrowser: false };
  }
  const ua = navigator.userAgent;
  const isIos =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isInAppBrowser = /(WhatsApp|FBAN|FBAV|Instagram|Line|TikTok)/i.test(ua);
  const isSafari = isIos && /Safari/.test(ua) && !/(CriOS|FxiOS|EdgiOS|OPiOS)/.test(ua) && !isInAppBrowser;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;

  return { isIos, isSafari, isStandalone, isInAppBrowser };
}
