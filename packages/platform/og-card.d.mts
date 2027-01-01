export const OG_CARD_WIDTH: 1200;
export const OG_CARD_HEIGHT: 630;
export const HIDE_AVATAR_LABELS: Set<string>;

export type OgCardKind = 'starter_pack' | 'collection' | 'article' | 'post' | 'profile' | 'feed';

export interface OgCardAvatarInput {
  handle?: string | null;
  displayName?: string | null;
  initials?: string | null;
  sensitive?: boolean;
  muted?: boolean;
  blocked?: boolean;
  labels?: string[];
}

export interface OgCardRenderInput {
  kind?: OgCardKind | string;
  title?: string;
  subtitle?: string;
  meta?: string;
  avatars?: OgCardAvatarInput[];
}

export interface OgCardSvgResult {
  svg: string;
  hiddenAvatarCount: number;
  visibleAvatarCount: number;
  width: 1200;
  height: 630;
}

export interface OgCardPngResult extends OgCardSvgResult {
  png: Buffer;
}

export interface OgCardMetadataInput {
  kind?: OgCardKind | string;
  id?: string | null;
  slug?: string | null;
  title?: string | null;
  description?: string | null;
  visibility?: 'public' | 'unlisted' | 'private' | string;
  found?: boolean;
  origin?: string;
}

export interface OgCardMetadataResult {
  title: string;
  description: string;
  ogImageUrl: string | null;
  openGraph: {
    title: string;
    description: string;
    type: 'article' | 'website';
    images: Array<{ url: string; width: 1200; height: 630; alt: string }>;
  };
}

export function isAvatarHidden(avatar: OgCardAvatarInput | null | undefined): boolean;
export function buildOgCardSvg(input?: OgCardRenderInput): OgCardSvgResult;
export function renderOgCardPng(input?: OgCardRenderInput): Promise<OgCardPngResult>;
export function renderOgCardMetadata(input?: OgCardMetadataInput): OgCardMetadataResult;
