import QRCode from 'qrcode';

/**
 * Encodes a single ZATCA Phase 1 TLV (Tag-Length-Value) field using UTF-8 byte length.
 * Tag 1: Seller Name
 * Tag 2: VAT Registration Number
 * Tag 3: Timestamp (ISO 8601)
 * Tag 4: Invoice Total (with VAT)
 * Tag 5: VAT Total
 */
function encodeTlvField(tag: number, value: string): Buffer {
  const valueBuf = Buffer.from(value, 'utf8');
  if (valueBuf.length > 255) {
    throw new Error(`ZATCA TLV field tag ${tag} exceeds 255 bytes`);
  }
  return Buffer.concat([Buffer.from([tag, valueBuf.length]), valueBuf]);
}

export interface ZatcaQrPayload {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  invoiceTotal: number;
  vatTotal: number;
}

export function generateZatcaTlvBase64(payload: ZatcaQrPayload): string {
  const buffers = [
    encodeTlvField(1, payload.sellerName.trim() || 'Restaurant'),
    encodeTlvField(2, payload.vatNumber.trim() || '300000000000003'),
    encodeTlvField(3, payload.timestamp),
    encodeTlvField(4, payload.invoiceTotal.toFixed(2)),
    encodeTlvField(5, payload.vatTotal.toFixed(2)),
  ];
  return Buffer.concat(buffers).toString('base64');
}

export function decodeZatcaTlvBase64(base64: string): Record<number, string> {
  const buf = Buffer.from(base64, 'base64');
  const result: Record<number, string> = {};
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const tag = buf[offset];
    const len = buf[offset + 1];
    offset += 2;
    const val = buf.subarray(offset, offset + len).toString('utf8');
    result[tag] = val;
    offset += len;
  }
  return result;
}

export async function generateQrSvg(tlvBase64: string): Promise<string> {
  return QRCode.toString(tlvBase64, {
    type: 'svg',
    margin: 1,
    width: 168,
    errorCorrectionLevel: 'M',
  });
}
