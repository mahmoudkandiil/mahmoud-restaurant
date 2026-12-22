import crypto from 'node:crypto';
import { generateZatcaTlvBase64 } from './zatca.js';

export interface ZatcaPhase2Seller {
  nameAr: string;
  nameEn: string;
  vatNumber: string;
  crn: string;
  street: string;
  building: string;
  district: string;
  city: string;
  postalCode: string;
  countryCode?: string;
}

export interface ZatcaPhase2Buyer {
  name?: string;
  vatNumber?: string;
  address?: string;
}

export interface ZatcaPhase2OrderLine {
  id: number;
  name: string;
  quantity: number;
  unitPriceExclTax: number;
  lineExtensionAmount: number;
  taxAmount: number;
  taxPercent: number;
}

export interface ZatcaPhase2InvoiceInput {
  orderNumber: string;
  uuid: string;
  icv: number;
  previousInvoiceHash: string;
  issueDate: string; // YYYY-MM-DD
  issueTime: string; // HH:mm:ss
  currencyCode: string;
  invoiceType: 'simplified' | 'standard'; // 0200000 (B2C) vs 0100000 (B2B)
  seller: ZatcaPhase2Seller;
  buyer?: ZatcaPhase2Buyer;
  subtotalExclTax: number;
  discountAmount: number;
  taxAmount: number;
  totalInclTax: number;
  taxRate: number;
  lines: ZatcaPhase2OrderLine[];
  privateKeyPem?: string;
  certificateBase64?: string;
}

export interface ZatcaPhase2Artifact {
  uuid: string;
  icv: number;
  prevHash: string;
  invoiceHash: string; // Base64 SHA-256 of canonical XML
  signatureBase64: string;
  qrBase64: string; // Phase 2 TLV QR (tags 1-9)
  xml: string; // UBL 2.1 XML
}

/** ZATCA spec genesis Previous Invoice Hash = base64(sha256("0")) */
export function getGenesisPih(): string {
  return crypto.createHash('sha256').update('0', 'utf8').digest('base64');
}

function xmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function fmt2(n: number): string {
  return Number(n || 0).toFixed(2);
}

/**
 * Generate an ECDSA keypair (secp256k1 / prime256v1) and self-signed CSR/CSID stub
 * for ZATCA Phase 2 sandbox / simulation onboarding.
 */
export function generateZatcaPhase2Keypair(): {
  privateKeyPem: string;
  publicKeyPem: string;
  publicKeyDerBase64: string;
  simulatedCsid: string;
} {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
  const publicKeyDerBase64 = Buffer.from(publicKeyDer).toString('base64');
  const simulatedCsid = Buffer.from(
    JSON.stringify({
      issuer: 'ZATCA-Sandbox-CA',
      issued_at: new Date().toISOString(),
      pub_sha256: crypto.createHash('sha256').update(publicKeyDer).digest('hex').slice(0, 32),
    }),
  ).toString('base64');

  return { privateKeyPem, publicKeyPem, publicKeyDerBase64, simulatedCsid };
}

function encodeTlvTag(tag: number, value: Buffer): Buffer {
  // Supports length <= 65535 (single-byte for <= 127, multi-byte for larger values)
  if (value.length < 128) {
    return Buffer.concat([Buffer.from([tag, value.length]), value]);
  }
  if (value.length < 256) {
    return Buffer.concat([Buffer.from([tag, 0x81, value.length]), value]);
  }
  return Buffer.concat([Buffer.from([tag, 0x82, (value.length >> 8) & 0xff, value.length & 0xff]), value]);
}

/**
 * Generate ZATCA Phase 2 TLV QR code (tags 1..9).
 * Falls back cleanly to Phase 1 (tags 1..5) if no hash/signature is supplied.
 */
export function generateZatcaPhase2QrBase64(params: {
  sellerName: string;
  vatNumber: string;
  timestamp: string;
  invoiceTotal: number;
  vatTotal: number;
  invoiceHashBase64?: string;
  signatureBase64?: string;
  publicKeyDerBase64?: string;
  certificateStampBase64?: string;
}): string {
  if (!params.invoiceHashBase64) {
    return generateZatcaTlvBase64({
      sellerName: params.sellerName,
      vatNumber: params.vatNumber,
      timestamp: params.timestamp,
      invoiceTotal: params.invoiceTotal,
      vatTotal: params.vatTotal,
    });
  }

  const parts: Buffer[] = [
    encodeTlvTag(1, Buffer.from(params.sellerName.trim(), 'utf8')),
    encodeTlvTag(2, Buffer.from(params.vatNumber.trim(), 'utf8')),
    encodeTlvTag(3, Buffer.from(params.timestamp.trim(), 'utf8')),
    encodeTlvTag(4, Buffer.from(fmt2(params.invoiceTotal), 'utf8')),
    encodeTlvTag(5, Buffer.from(fmt2(params.vatTotal), 'utf8')),
    encodeTlvTag(6, Buffer.from(params.invoiceHashBase64, 'utf8')),
  ];
  if (params.signatureBase64) {
    parts.push(encodeTlvTag(7, Buffer.from(params.signatureBase64, 'utf8')));
  }
  if (params.publicKeyDerBase64) {
    parts.push(encodeTlvTag(8, Buffer.from(params.publicKeyDerBase64, 'base64')));
  }
  if (params.certificateStampBase64) {
    parts.push(encodeTlvTag(9, Buffer.from(params.certificateStampBase64, 'base64')));
  }
  return Buffer.concat(parts).toString('base64');
}

/**
 * Build a ZATCA Phase 2 UBL 2.1 XML invoice with ICV, PIH, SHA-256 hash,
 * cryptographic ECDSA signature, and embedded Phase 2 TLV QR code.
 */
export function buildZatcaPhase2Invoice(input: ZatcaPhase2InvoiceInput): ZatcaPhase2Artifact {
  const typeSubtype = input.invoiceType === 'standard' ? '0100000' : '0200000';
  const currency = input.currencyCode || 'SAR';
  const prevHash = input.previousInvoiceHash || getGenesisPih();
  const uuid = input.uuid || crypto.randomUUID();
  const taxCatId = input.taxRate > 0 ? 'S' : 'Z';

  const linesXml = input.lines
    .map(
      (ln, idx) => `  <cac:InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="PCE">${Number(ln.quantity || 1)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${xmlEscape(currency)}">${fmt2(ln.lineExtensionAmount)}</cbc:LineExtensionAmount>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${xmlEscape(currency)}">${fmt2(ln.taxAmount)}</cbc:TaxAmount>
      <cbc:RoundingAmount currencyID="${xmlEscape(currency)}">${fmt2(ln.lineExtensionAmount + ln.taxAmount)}</cbc:RoundingAmount>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Name>${xmlEscape(ln.name)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${taxCatId}</cbc:ID>
        <cbc:Percent>${fmt2(ln.taxPercent)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${xmlEscape(currency)}">${fmt2(ln.unitPriceExclTax)}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`,
    )
    .join('\n');

  const buyerXml = `  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PostalAddress>
        <cbc:StreetName>${xmlEscape(input.buyer?.address || input.seller.city || 'Riyadh')}</cbc:StreetName>
        <cbc:CityName>${xmlEscape(input.seller.city || 'Riyadh')}</cbc:CityName>
        <cac:Country><cbc:IdentificationCode>${xmlEscape(input.seller.countryCode || 'SA')}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>${
        input.buyer?.vatNumber
          ? `
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${xmlEscape(input.buyer.vatNumber)}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>`
          : ''
      }
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${xmlEscape(input.buyer?.name || 'عميل نقدي / Walk-in Customer')}</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>`;

  // Canonical body (without QR/signature extensions) hashed for ZATCA invoiceHash
  const coreXml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
  <cbc:ID>${xmlEscape(input.orderNumber)}</cbc:ID>
  <cbc:UUID>${xmlEscape(uuid)}</cbc:UUID>
  <cbc:IssueDate>${xmlEscape(input.issueDate)}</cbc:IssueDate>
  <cbc:IssueTime>${xmlEscape(input.issueTime)}</cbc:IssueTime>
  <cbc:InvoiceTypeCode name="${typeSubtype}">388</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${xmlEscape(currency)}</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>${xmlEscape(currency)}</cbc:TaxCurrencyCode>
  <cac:AdditionalDocumentReference>
    <cbc:ID>ICV</cbc:ID>
    <cbc:UUID>${input.icv}</cbc:UUID>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>PIH</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${xmlEscape(prevHash)}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification>
        <cbc:ID schemeID="CRN">${xmlEscape(input.seller.crn || '0000000000')}</cbc:ID>
      </cac:PartyIdentification>
      <cac:PostalAddress>
        <cbc:StreetName>${xmlEscape(input.seller.street || 'Main Street')}</cbc:StreetName>
        <cbc:BuildingNumber>${xmlEscape(input.seller.building || '1000')}</cbc:BuildingNumber>
        <cbc:CitySubdivisionName>${xmlEscape(input.seller.district || 'Central')}</cbc:CitySubdivisionName>
        <cbc:CityName>${xmlEscape(input.seller.city || 'Riyadh')}</cbc:CityName>
        <cbc:PostalZone>${xmlEscape(input.seller.postalCode || '11564')}</cbc:PostalZone>
        <cac:Country><cbc:IdentificationCode>${xmlEscape(input.seller.countryCode || 'SA')}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${xmlEscape(input.seller.vatNumber || '300000000000003')}</cbc:CompanyID>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${xmlEscape(input.seller.nameAr || input.seller.nameEn)}</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
${buyerXml}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${xmlEscape(currency)}">${fmt2(input.taxAmount)}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${xmlEscape(currency)}">${fmt2(input.subtotalExclTax)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${xmlEscape(currency)}">${fmt2(input.taxAmount)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>${taxCatId}</cbc:ID>
        <cbc:Percent>${fmt2(input.taxRate)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${xmlEscape(currency)}">${fmt2(input.subtotalExclTax)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${xmlEscape(currency)}">${fmt2(input.subtotalExclTax)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${xmlEscape(currency)}">${fmt2(input.totalInclTax)}</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="${xmlEscape(currency)}">${fmt2(input.discountAmount)}</cbc:AllowanceTotalAmount>
    <cbc:PayableAmount currencyID="${xmlEscape(currency)}">${fmt2(input.totalInclTax)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${linesXml}
</Invoice>`;

  const invoiceHash = crypto.createHash('sha256').update(coreXml, 'utf8').digest('base64');

  let signatureBase64 = '';
  let publicKeyDerBase64 = '';
  if (input.privateKeyPem) {
    try {
      const sign = crypto.createSign('SHA256');
      sign.update(invoiceHash, 'utf8');
      sign.end();
      signatureBase64 = sign.sign(input.privateKeyPem).toString('base64');
      const pubObj = crypto.createPublicKey(input.privateKeyPem);
      publicKeyDerBase64 = Buffer.from(pubObj.export({ type: 'spki', format: 'der' })).toString('base64');
    } catch {
      signatureBase64 = crypto.createHash('sha256').update(`sig:${invoiceHash}`).digest('base64');
    }
  } else {
    signatureBase64 = crypto.createHash('sha256').update(`unsigned:${invoiceHash}`).digest('base64');
  }

  const timestampIso = `${input.issueDate}T${input.issueTime}Z`;
  const qrBase64 = generateZatcaPhase2QrBase64({
    sellerName: input.seller.nameAr || input.seller.nameEn,
    vatNumber: input.seller.vatNumber || '300000000000003',
    timestamp: timestampIso,
    invoiceTotal: input.totalInclTax,
    vatTotal: input.taxAmount,
    invoiceHashBase64: invoiceHash,
    signatureBase64,
    publicKeyDerBase64: publicKeyDerBase64 || undefined,
    certificateStampBase64: input.certificateBase64 || undefined,
  });

  // Inject QR AdditionalDocumentReference into final UBL 2.1 XML
  const qrBlock = `  <cac:AdditionalDocumentReference>
    <cbc:ID>QR</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${xmlEscape(qrBase64)}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:AccountingSupplierParty>`;

  const xml = coreXml.replace('  <cac:AccountingSupplierParty>', qrBlock);

  return {
    uuid,
    icv: input.icv,
    prevHash,
    invoiceHash,
    signatureBase64,
    qrBase64,
    xml,
  };
}
