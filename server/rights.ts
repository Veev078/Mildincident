import type { PhotoEvidence, Preset, Rights, RightsEvidence } from '../shared/domain.ts';

const cropCredit = 'Cropped and resized';
const nativeCredit = 'Presented at native size';
const fitCredit = 'Fit to frame without cropping';
const compositionCredit = 'Composed with editorial text';
const supportedLicense = /^https?:\/\/creativecommons\.org\/(?:(publicdomain)\/(zero|mark)\/1\.0|(licenses)\/(by)\/(1\.0|2\.0|2\.5|3\.0|4\.0))(?:\/(?:deed|legalcode)(?:\.[a-z_-]+)?)?\/?$/i;
const shareAlikeLicense = /^https?:\/\/creativecommons\.org\/licenses\/by-sa\/(1\.0|2\.0|2\.5|3\.0|4\.0)(?:\/(?:deed|legalcode)(?:\.[a-z_-]+)?)?\/?$/i;
const unchangedLicense = /^https?:\/\/creativecommons\.org\/licenses\/by-nd\/4\.0(?:\/(?:deed|legalcode)(?:\.[a-z_-]+)?)?\/?$/i;
export const shareAlikeVersion = (value: string) => value.match(shareAlikeLicense)?.[1];
export function instagramPlatformGrant(value: string) {
  const terms = value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  return terms.split(/[.;\n]/).some(clause => /\binstagram\b/.test(clause) &&
    /\b(?:licen[cs]e|licenca)\b/.test(clause) && /\b(?:transferable|transferivel)\b/.test(clause) &&
    /\b(?:sub[- ]?licens(?:able|e|ing)|sublicenciavel|sublicenciamento)\b/.test(clause) &&
    !/\b(?:non[- ]?|(?:not|no|sem|nao) (?:\w+ ){0,3})(?:transfer|sub[- ]?licen)/.test(clause));
}
const ownedUploadLicense = 'Creator-owned file';
const ownedUploadStatement = 'The editor confirmed ownership and the rights to edit and use this upload on commercial social channels.';
export const hasUsableCredit = (value: string) => Boolean(value.trim() && !/^(?:(?:back|go|return|view|open|visit)\s+(?:to\s+)?(?:the\s+)?(?:profile|photostream|albums?)|photostream|profile|about|albums?|follow|unknown)$/i.test(value.trim()));
export const privateGrantLicense = 'Creator permission';
export const sourceRestrictions = 'The original record flags additional rights or restrictions.';
const creditText = {
  en: { heading: 'Image credits', crop: cropCredit, composition: compositionCredit, native: nativeCredit, fit: fitCredit },
  'pt-BR': { heading: 'Créditos das imagens', crop: 'Imagem recortada e redimensionada', composition: 'Composição com texto editorial', native: 'Apresentada em tamanho nativo', fit: 'Ajustada ao quadro sem recorte' },
  es: { heading: 'Créditos de las imágenes', crop: 'Imagen recortada y redimensionada', composition: 'Composición con texto editorial', native: 'Presentada en tamaño nativo', fit: 'Ajustada al marco sin recorte' },
  fr: { heading: 'Crédits des images', crop: 'Image recadrée et redimensionnée', composition: 'Composition avec texte éditorial', native: 'Présentée à sa taille d’origine', fit: 'Ajustée au cadre sans recadrage' },
};

export function ownedUploadRights(source: string): RightsEvidence {
  return { kind: 'owned-upload', url: source, license: ownedUploadLicense, statement: ownedUploadStatement,
    checkedAt: new Date().toISOString(), flags: [] };
}

const currentEvidence = (rights: RightsEvidence) => {
  const checked = Date.parse(rights.checkedAt);
  return Number.isFinite(checked) && Date.now() - checked <= 30 * 86_400_000;
};

// CC BY-ND 4.0 sections 2(a)(1), 2(a)(4) and 3(a) permit sharing a credited, unadapted image.
export function allowsUnmodifiedReproduction(photo: PhotoEvidence) {
  const { rights } = photo;
  return unchangedLicense.test(rights.license) && ['item-record', 'image-object'].includes(rights.kind) &&
    Boolean(rights.statement && photo.imageUrl) && !rights.flags.length && currentEvidence(rights) &&
    hasUsableCredit(photo.creator) && photo.creditRole !== 'courtesy';
}

export function canPreview(photo: PhotoEvidence) {
  const { rights } = photo;
  if (!photo.vision || photo.pageContextOnly || !['exact', 'contextual'].includes(photo.relevance)) return false;
  if (rights.kind === 'private-grant') return !rights.flags.length && imageRights(photo, true).status === 'ready';
  if (!currentEvidence(rights)) return false;
  if (rights.preview?.scope === 'private-thumbnail' && rights.preview.statement && rights.preview.url === photo.source &&
      rights.flags.every(flag => flag === sourceRestrictions) && photo.imageUrl && hasUsableCredit(photo.creator) && photo.creditRole !== 'courtesy') return true;
  if (rights.flags.length) return false;
  if (photo.previewAllowed) return true;
  if (allowsUnmodifiedReproduction(photo)) return true;
  if (rights.kind === 'lead' || !rights.statement) return false;
  const cc = rights.license.match(supportedLicense);
  const shareAlike = shareAlikeVersion(rights.license);
  // These grants permit reproducing the original across media. The private, credited
  // thumbnail preserves the full frame. Instagram's separate terms still apply to export.
  if (shareAlike && shareAlike !== '1.0' && ['item-record', 'image-object'].includes(rights.kind)) {
    return Boolean(photo.imageUrl && hasUsableCredit(photo.creator) && photo.creditRole !== 'courtesy');
  }
  return Boolean((cc && (!cc[4] || (hasUsableCredit(photo.creator) && photo.creditRole !== 'courtesy'))) || (rights.kind === 'permission' && photo.creator && rights.license === 'Documented social reuse'));
}

export function imageRights(photo: PhotoEvidence, hasImage: boolean, use: 'organic' | 'paid' = 'organic'): Rights {
  const { rights } = photo;
  const result = (status: Rights['status'], label: string, reason: string, credit = '', edits = false): Rights =>
    ({ status, label, reason, credit, edits });

  if (photo.visualRelation?.role === 'reference') {
    return result('research', 'Research only', 'The frame is a documented editorial reference.');
  }

  if (photo.fileState === 'small') {
    return result('research', 'Research only', photo.medium === 'digital-artifact'
      ? 'Original digital artifact at its native size. Find a higher-resolution view or a documented display photograph for the carousel.'
      : 'The original is too small for the carousel. Look for a larger file from this source.');
  }
  const context = photo.relevance === 'contextual' && photo.vision && photo.verifiedContext;
  if (photo.pageContextOnly || (photo.relevance !== 'exact' && !context) || (!hasImage && photo.fileState !== 'verified')) {
    return result('research', 'Research only', photo.matchNote || 'The original image has not been verified.');
  }
  if (rights.flags.length) {
    return result('attention', 'Needs attention', rights.flags[0]);
  }
  if (rights.kind === 'private-grant') {
    const grant = rights.privateGrant;
    if (!grant || rights.license !== privateGrantLicense || !rights.statement || !grant.attribution || !grant.assetHash || !grant.holder || !grant.recipient ||
        !['organic', 'organic-and-paid'].includes(grant.use)) {
      return result('attention', 'Needs attention', 'The private permission record is incomplete.');
    }
    if (grant.expiresOn && grant.expiresOn < new Date().toISOString().slice(0, 10)) {
      return result('attention', 'Needs attention', 'The creator permission expired. Record a current grant before using the image.');
    }
    if (use === 'paid' && grant.use !== 'organic-and-paid') {
      return result('attention', 'Needs attention', 'The creator permitted organic Instagram use. Paid promotion requires separate permission.');
    }
    if (!hasImage) return result('research', 'Research only', 'Retrieve the verified original before using the creator permission.');
    return result('ready', 'Ready to use', grant.use === 'organic' ? 'Creator permission for organic Instagram posts.' : 'Creator permission for organic and paid Instagram use.',
      [grant.attribution, cropCredit].join(' · '), true);
  }
  if (rights.kind === 'owned-upload' && rights.license === ownedUploadLicense && rights.statement === ownedUploadStatement) {
    if (!hasImage) return result('research', 'Research only', 'The original upload is unavailable.');
    return photo.creator
      ? result('ready', 'Ready to use', 'Creator ownership and reuse rights confirmed by the editor.', [photo.title, photo.creator, cropCredit].join(' · '), true)
      : result('attention', 'Needs attention', 'Add the creator credit for this original upload.');
  }
  if (!photo.imageUrl) {
    return result('attention', 'Needs attention', 'A publicly retrievable original is required for handoff.');
  }
  if (rights.kind === 'lead' || !rights.statement) {
    return result('research', 'Research only', 'The original source does not provide verified reuse terms for this image.');
  }
  if (!currentEvidence(rights)) {
    return result('attention', 'Needs attention', 'The original reuse evidence needs a fresh source check. Find better photos to refresh it.');
  }
  // Evidence is created by the originating source adapter, never by an image search index or the vision model.
  const cc = rights.license.match(supportedLicense);
  const shareAlike = shareAlikeVersion(rights.license);
  if (shareAlike) {
    return result('research', 'Research only', 'CC BY-SA ' + shareAlike +
      ' is documented. Adaptations require a compatible license. Studio needs a separate grant covering Instagram’s platform license to export this image.');
  }
  const isPermission = rights.kind === 'permission' && rights.license === 'Documented social reuse';
  if (allowsUnmodifiedReproduction(photo)) {
    return result('research', 'Research only', 'CC BY-ND 4.0 permits unmodified reproduction with credit. A separate grant is needed for Instagram export.');
  }
  if (!cc && !isPermission) {
    return result('research', 'Research only', 'The recorded terms do not establish reuse with edits for this Instagram draft.');
  }
  const attributionRequired = isPermission || Boolean(cc?.[4]);
  if (attributionRequired && (!hasUsableCredit(photo.creator) || (cc?.[4] && photo.creditRole === 'courtesy'))) {
    return result('attention', 'Needs attention', 'The applicable permission requires a creator credit. Look for the original credited image.');
  }
  if (!hasImage) return result('research', 'Research only', 'The source documents reuse, but the original file still needs to be retrieved.');
  const license = isPermission ? rights.license : cc?.[4] ? 'CC BY ' + cc[5] : cc?.[2] === 'zero' ? 'CC0 1.0' : 'Public domain';
  const credit = attributionRequired
    ? [photo.title, photo.creator, license, photo.source, isPermission ? rights.url : rights.license, cropCredit].join(' · ')
    : [photo.creator || photo.sourceName, photo.sourceName === photo.creator ? '' : photo.sourceName, license].filter(Boolean).join(' · ');
  return result('ready', 'Ready to use', license + ' documented for this image.',
    context ? 'Context · ' + context + ' · ' + credit : credit, true);
}

export function slideCredit(credit: string, composed: boolean, native = false, contained = false) {
  if (!credit) return credit;
  const parts = credit.split(' · ').filter(part => !(native || contained) || part !== cropCredit);
  if (native) parts.push(nativeCredit);
  else if (contained) parts.push(fitCredit);
  if (composed) parts.push(compositionCredit);
  return parts.join(' · ');
}

export function prepareCaption(caption: string, credits: string[], language: Preset['language'] = 'en') {
  const unique = [...new Set(credits.filter(Boolean))];
  const labels = creditText[language];
  const lines = unique.map(credit => credit.split(' · ').map(part =>
    part === cropCredit ? labels.crop : part === compositionCredit ? labels.composition : part === nativeCredit ? labels.native : part === fitCredit ? labels.fit : part).join(' · '));
  return lines.length ? caption.trimEnd() + '\n\n' + labels.heading + '\n' + lines.join('\n') : caption.trimEnd();
}
