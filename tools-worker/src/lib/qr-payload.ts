export type QrMode = 'text' | 'wifi' | 'email' | 'phone';

export type QrInput =
  | { mode: 'text'; text: string }
  | { mode: 'wifi'; ssid: string; password: string; encryption: 'WPA' | 'WEP' | 'nopass'; hidden: boolean }
  | { mode: 'email'; address: string; subject: string; body: string }
  | { mode: 'phone'; number: string };

const escapeWifiField = (value: string): string => value.replace(/([\\;,:"])/g, '\\$1');

export function buildQrPayload(input: QrInput): string {
  switch (input.mode) {
    case 'text':
      return input.text.trim();
    case 'wifi': {
      const ssid = input.ssid.trim();
      if (!ssid) return '';
      const auth = input.encryption;
      const passPart = auth === 'nopass' ? '' : `P:${escapeWifiField(input.password)};`;
      const hiddenPart = input.hidden ? 'H:true;' : '';
      return `WIFI:T:${auth};S:${escapeWifiField(ssid)};${passPart}${hiddenPart};`;
    }
    case 'email': {
      const address = input.address.trim();
      if (!address) return '';
      const params = new URLSearchParams();
      if (input.subject.trim()) params.set('subject', input.subject.trim());
      if (input.body.trim()) params.set('body', input.body.trim());
      const query = params.toString();
      return query ? `mailto:${address}?${query}` : `mailto:${address}`;
    }
    case 'phone': {
      const cleaned = input.number.trim().replace(/[^\d+*#]/g, '');
      return cleaned ? `tel:${cleaned}` : '';
    }
  }
}
