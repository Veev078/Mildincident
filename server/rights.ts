import type { PhotoEvidence, Preset, Rights } from '../shared/domain.ts';

const cropCredit = 'Cropped and resized';
const creditText = {
  en: { heading: 'Image credits', crop: cropCredit },
  'pt-BR': { heading: 'Créditos das imagens', crop: 'Imagem recortada e redimensionada' },
  es: { heading: 'Créditos de las imágenes', crop: 'Imagen recortada y redimensionada' },
  fr: { heading: 'Crédits des images', crop: 'Image recadrée et redimensionnée' },
};

export function imageRights(photo: PhotoEvidence, hasImage: boolean): Rights {
  const { rights } = photo;
  const result = (status: Rights['status'], label: string, reason: string, credit = '', edits = false): Rights =>
    ({ status, label, reason, credit, edits });

  if (photo.pageContextOnly || photo.relevance !== 'exact' || !hasImage) {
    return result('research', 'Research only', photo.matchNote || 'The original image has not been verified.');
  }
  if (rights.flags.length) {
    return result('attention', 'Needs attention', rights.flags[0]);
  }
  if (!photo.imageUrl) {
    return result('attention', 'Needs attention', 'A publicly retrievable original is required for handoff.');
  }
  if (rights.kind === 'lead' || !rights.statement) {
    return result('research', 'Research only', 'The original source does not provide verified reuse terms for this image.');
  }
  const checked = Date.parse(rights.checkedAt);
  if (!Number.isFinite(checked) || Date.now() - checked > 30 * 86_400_000) {
    return result('attention', 'Needs attention', 'The original reuse evidence needs a fresh source check. Find better photos to refresh it.');
  }
  // Evidence is created by the originating source adapter, never by an image search index or the vision model.
  const cc = rights.license.match(/^https?:\/\/creativecommons\.org\/(?:(publicdomain)\/(zero|mark)\/1\.0|(licenses)\/(by)\/(1\.0|2\.0|2\.5|3\.0|4\.0))\/?$/i);
  const isPermission = rights.kind === 'permission' && rights.license === 'Documented social reuse';
  if (!cc && !isPermission) {
    return result('research', 'Research only', 'The recorded terms do not establish reuse with edits for this Instagram draft.');
  }
  const attributionRequired = isPermission || Boolean(cc?.[4]);
  if (attributionRequired && !photo.creator) {
    return result('attention', 'Needs attention', 'The applicable permission requires a creator credit. Look for the original credited image.');
  }
  const license = isPermission ? rights.license : cc?.[4] ? 'CC BY ' + cc[5] : cc?.[2] === 'zero' ? 'CC0 1.0' : 'Public domain';
  const credit = attributionRequired
    ? [photo.title, photo.creator, license, photo.source, isPermission ? rights.url : rights.license, cropCredit].join(' · ')
    : [photo.creator || photo.sourceName, photo.sourceName === photo.creator ? '' : photo.sourceName, license].filter(Boolean).join(' · ');
  return result('ready', 'Ready to use', license + ' documented for this image.', credit, true);
}

export function prepareCaption(caption: string, credits: string[], language: Preset['language'] = 'en') {
  const unique = [...new Set(credits.filter(Boolean))];
  const labels = creditText[language];
  const lines = unique.map(credit => credit.endsWith(' · ' + cropCredit)
    ? credit.slice(0, -cropCredit.length) + labels.crop : credit);
  return lines.length ? caption.trimEnd() + '\n\n' + labels.heading + '\n' + lines.join('\n') : caption.trimEnd();
}
