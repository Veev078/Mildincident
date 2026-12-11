import type { PhotoEvidence, PrivatePermissionInput } from '../shared/domain.ts';
import { AppError } from './errors.ts';
import { hasUsableCredit, instagramPlatformGrant, privateGrantLicense, shareAlikeVersion } from './rights.ts';

const plain = (value: string) => value.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const names = (copy: string, value: string) => value.length > 2 && (' ' + copy + ' ').includes(' ' + value + ' ');

export function recordCreatorGrant(asset: PhotoEvidence, checksum: string | null, input: PrivatePermissionInput, recipient: string) {
  const confirmedContext = asset.relevance === 'contextual' && asset.vision && Boolean(asset.verifiedContext);
  if (!checksum || (asset.relevance !== 'exact' && !confirmedContext) || asset.pageContextOnly ||
      asset.visualRelation?.role === 'reference' || asset.fileState === 'small' || asset.fileState === 'unavailable') {
    throw new AppError(422, 'permission_original', 'Identify and add the exact original image before recording a private grant.');
  }
  if (asset.rights.flags.length) throw new AppError(422, 'permission_conflict', 'Resolve the source’s conflicting restrictions before recording permission.');
  if (hasUsableCredit(asset.creator) && plain(asset.creator) !== plain(input.holder)) {
    throw new AppError(422, 'permission_holder', 'The sender does not match the credited rights holder for this file.');
  }
  const today = new Date().toISOString().slice(0, 10);
  if (input.receivedOn > today || (input.expiresOn && input.expiresOn < today)) {
    throw new AppError(422, 'permission_dates', 'Enter a valid received date and a grant that is in effect today.');
  }
  const grant = plain(input.grant);
  const urls = (input.grant.match(/https:\/\/[^\s<>"']+/g) ?? []).map(url => url.replace(/[\]),;.!?]+$/, ''));
  const directLink = asset.imageUrl && urls.includes(asset.imageUrl);
  const specificRecord = !asset.imageUrl && urls.includes(asset.source) && names(grant, plain(asset.title));
  const exactFile = input.grant.includes(checksum) || directLink || specificRecord;
  const organic = /\b(organic|organico|organica|unpaid|nao patrocinad[oa])\b/.test(grant);
  const paid = /\b(paid (?:promotion|media|advertising|ads|use)|boost(?:s|ed|ing)?|promoc(?:ao|oes) paga[s]?|anuncio[s]? pago[s]?|impulsionamento)\b/.test(grant);
  const paidDenied = /\b(no|not|without|sem|proibid[oa])\b(?: \w+){0,4} (paid|boost(?:s|ed|ing)?|promoc(?:ao|oes) paga[s]?|anuncio[s]? pago[s]?|impulsionamento)\b/.test(grant);
  const denied = /\b(non commercial|noncommercial|nao comercial|vedado o uso comercial|no commercial use|not for commercial|not for business|personal use only|editorial use only|no derivatives|all rights reserved|unless|subject to|revoked|desde que|sujeit[oa] a|nao autoriz[a-z]*|(?:no|not|sem) (?:instagram|posting|publication|cropping|edits?|edit(?:ing)?|recort[eo]s?|edicao|publicacao))\b/.test(grant);
  const mentionsLimit = /\b(until|expires?|expiration|for (?:\d+|one|two|three|six|twelve) (?:days?|months?|years?)|validade|ate o dia|ate \d+)\b/.test(grant);
  const writtenExpiry = input.grant.match(/\b(?:until|expires?(?: on)?|expiration(?: date)?|validade|at[eé])\s*:?\s*(\d{4}-\d\d-\d\d)\b/i)?.[1];
  const permission = /\b(?:(?:i|we) (?:hereby )?(?:authoriz[ez]|grant|permit|give (?:you |[\w ]{3,60} )?permission)|you have my permission|(?:eu |nos )?(?:autorizo|autorizamos|permito|permitimos))\b/.test(grant);
  const publishing = /\b(post(?:s|ing)?|publish(?:es|ing)?|publica(?:r|cao)|distribut(?:e|ion)|compartilha(?:r|mento))\b/.test(grant);
  const crops = /\b(crop(?:s|ping)?|edit(?:s|ing)?|recort(?:e|es|ar)|edicao|editar)\b/.test(grant);
  if (!exactFile || !names(grant, plain(recipient)) || !permission || !/\binstagram\b/.test(grant) || !organic || !publishing || !crops || denied ||
      (mentionsLimit && !input.expiresOn) || (writtenExpiry && input.expiresOn !== writtenExpiry) ||
      (input.use === 'organic-and-paid' && (!paid || paidDenied || /\b(organic only|only organic|somente organico)\b/.test(grant)))) {
    throw new AppError(422, 'permission_scope', 'Use the rights holder’s grant naming this exact image and the brand, with permission to crop and publish on Instagram. Record any expiry and paid-use restrictions.');
  }
  if (shareAlikeVersion(asset.rights.license) && !instagramPlatformGrant(input.grant)) {
    throw new AppError(422, 'permission_platform', 'For this ShareAlike image, the separate grant must cover Instagram’s transferable and sublicensable platform license.');
  }
  return {
    ...asset, creator: hasUsableCredit(asset.creator) ? asset.creator : input.holder,
    rights: {
      kind: 'private-grant', url: '', license: privateGrantLicense, statement: input.grant, flags: [], checkedAt: new Date().toISOString(),
      privateGrant: { holder: input.holder, recipient, assetHash: checksum, channel: input.channel, use: input.use,
        attribution: input.attribution, receivedOn: input.receivedOn, expiresOn: input.expiresOn },
    },
  } satisfies PhotoEvidence;
}
