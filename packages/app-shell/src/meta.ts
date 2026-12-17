/**
 * Per-site document metadata: the title, description, Open Graph and Twitter
 * tags, canonical link and robots tag a page sets, plus a context the build's
 * prerender listens on to collect the same metadata without a DOM.
 *
 * @packageDocumentation
 */

import { createContext, useContext, useEffect, type Context } from 'react';

/** What a site's pages share: its name, origin and fallbacks. */
export interface DocumentMetaSite {
  /** The site name, suffixed to page titles and written to `og:site_name`. */
  name: string;
  /** The public origin canonical links point at, such as `https://example.com`. */
  origin: string;
  /** The description a page that sets none gets. */
  defaultDescription: string;
  /**
   * Builds the document title from a page title, or from nothing for a page
   * without one. Defaults to `Page | Site`, leaving a title that already names
   * the site as it is, and the site name alone without a page title.
   */
  titleTemplate?: (title?: string) => string;
  /**
   * The current path, read when a page sets no `canonicalPath`. Called on
   * every render like a hook, so a router hook fits, such as a function
   * returning `useLocation().pathname`. Without it such a page gets no
   * canonical link.
   */
  usePathname?: () => string;
  /**
   * Whether a page puts back the title and tags it replaced when it unmounts,
   * for applications where some routes set no metadata. Defaults to false:
   * every route sets its own.
   */
  restoreOnUnmount?: boolean;
}

/** The metadata one page sets. */
export interface DocumentMeta {
  /** The page title, before the site's template is applied. */
  title?: string | undefined;
  /** The page description; the site default when omitted or empty. */
  description?: string | undefined;
  /**
   * The canonical path, or an absolute `http(s)` URL. Defaults to the site's
   * `usePathname`.
   */
  canonicalPath?: string | undefined;
  /** Keeps the page out of search indexes and drops its canonical link. */
  noindex?: boolean | undefined;
}

/** One page's resolved metadata, as the head is written with it. */
export interface PageMeta {
  /** The full document title. */
  title: string;
  /** The description. */
  description: string;
  /** The canonical URL, or null for a noindex page or an unknown path. */
  canonicalUrl: string | null;
  /** Whether search should skip the page. */
  noindex: boolean;
}

/** A receiver for one page's metadata, such as a prerender collecting it. */
export type MetaSink = (meta: PageMeta) => void;

/** The metadata tools bound to one site. */
export interface DocumentMetaKit {
  /**
   * Writes a page's metadata to the document head after render, and hands it
   * to the enclosing `DocumentMetaSink` during render.
   */
  useDocumentMeta: (meta: DocumentMeta) => void;
  /** Receives each page's metadata, so a prerender can write it into HTML. */
  DocumentMetaSink: Context<MetaSink | null>;
  /** The absolute canonical URL of a path. */
  canonicalUrl: (pathname: string) => string;
  /** The full document title for a page title. */
  documentTitle: (title?: string) => string;
  /** Resolves a page's metadata against the site, without touching the DOM. */
  resolveMeta: (meta: DocumentMeta, pathname?: string) => PageMeta;
}

/** One tag the hook writes: how to find it and which attribute holds its value. */
interface HeadTag {
  selector: string;
  create: () => Element;
  valueAttribute: string;
}

/** A tag's value before the hook wrote it; null when the tag did not exist. */
interface HeadSnapshot {
  tag: HeadTag;
  previous: string | null;
}

/**
 * Removes trailing slashes, in linear time on any input.
 *
 * @param value - The path or origin.
 * @returns The value without trailing slashes, possibly empty.
 */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

/**
 * Removes trailing slashes from a URL path, keeping a bare root.
 *
 * @param path - The path.
 * @returns The path without trailing slashes, or `/`.
 */
function trimTrailingSlashes(path: string): string {
  const trimmed = stripTrailingSlashes(path);
  return trimmed === '' ? '/' : trimmed;
}

/**
 * The default title template: `Page | Site`, unless the page title already
 * names the site.
 *
 * @param name - The site name.
 * @param title - The page title, if any.
 * @returns The document title.
 */
function defaultTitle(name: string, title?: string): string {
  if (title === undefined || title === '') return name;
  return title.includes(name) ? title : `${title} | ${name}`;
}

/**
 * Describes a `<meta>` tag keyed by its `name` or `property` attribute.
 *
 * @param attribute - The attribute that names the tag.
 * @param key - The name or property.
 * @returns The tag description.
 */
function metaTag(attribute: 'name' | 'property', key: string): HeadTag {
  return {
    selector: `meta[${attribute}="${key}"]`,
    valueAttribute: 'content',
    create: () => {
      const element = document.createElement('meta');
      element.setAttribute(attribute, key);
      return element;
    },
  };
}

/** The canonical `<link>` tag. */
const CANONICAL_TAG: HeadTag = {
  selector: 'link[rel="canonical"]',
  valueAttribute: 'href',
  create: () => {
    const element = document.createElement('link');
    element.setAttribute('rel', 'canonical');
    return element;
  },
};

/**
 * Reads a head tag's current value.
 *
 * @param tag - The tag.
 * @returns Its value, or null when the tag is absent.
 */
function readTag(tag: HeadTag): string | null {
  const element = document.head.querySelector(tag.selector);
  return element === null
    ? null
    : (element.getAttribute(tag.valueAttribute) ?? '');
}

/**
 * Sets a head tag's value, creating the tag, or removes the tag for null.
 *
 * @param tag - The tag.
 * @param value - The value, or null to remove the tag.
 */
function writeTag(tag: HeadTag, value: string | null): void {
  let element = document.head.querySelector(tag.selector);
  if (value === null) {
    element?.remove();
    return;
  }
  if (element === null) {
    element = tag.create();
    document.head.appendChild(element);
  }
  element.setAttribute(tag.valueAttribute, value);
}

/**
 * Binds the metadata hook, prerender sink and URL helpers to one site.
 *
 * @param site - The site's name, origin, default description and options.
 * @returns The hook, the sink context and the helpers.
 */
export function createDocumentMeta(site: DocumentMetaSite): DocumentMetaKit {
  const origin = stripTrailingSlashes(site.origin);
  const restore = site.restoreOnUnmount ?? false;
  const usePathname = site.usePathname;
  const DocumentMetaSink = createContext<MetaSink | null>(null);
  DocumentMetaSink.displayName = 'DocumentMetaSink';

  const documentTitle = (title?: string): string =>
    site.titleTemplate
      ? site.titleTemplate(title)
      : defaultTitle(site.name, title);

  const canonicalUrl = (pathname: string): string => {
    if (/^https?:\/\//i.test(pathname)) return pathname;
    const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
    return `${origin}${trimTrailingSlashes(path)}`;
  };

  const resolveMeta = (meta: DocumentMeta, pathname?: string): PageMeta => {
    const noindex = meta.noindex ?? false;
    const path = meta.canonicalPath ?? pathname;
    return {
      title: documentTitle(meta.title),
      description:
        meta.description === undefined || meta.description === ''
          ? site.defaultDescription
          : meta.description,
      canonicalUrl: noindex || path === undefined ? null : canonicalUrl(path),
      noindex,
    };
  };

  const useCurrentPathname: () => string | undefined =
    usePathname ?? (() => undefined);

  const useDocumentMeta = (meta: DocumentMeta): void => {
    const sink = useContext(DocumentMetaSink);
    const pathname = useCurrentPathname();
    const resolved = resolveMeta(meta, pathname);
    sink?.(resolved);
    const { title, description, canonicalUrl: url, noindex } = resolved;

    useEffect(() => {
      const writes: [HeadTag, string | null][] = [
        [metaTag('name', 'description'), description],
        [metaTag('property', 'og:title'), title],
        [metaTag('property', 'og:description'), description],
        [metaTag('property', 'og:site_name'), site.name],
        [metaTag('name', 'twitter:title'), title],
        [metaTag('name', 'twitter:description'), description],
        [metaTag('name', 'robots'), noindex ? 'noindex' : null],
        [CANONICAL_TAG, url],
      ];
      if (url !== null) writes.push([metaTag('property', 'og:url'), url]);
      const previousTitle = document.title;
      const snapshots: HeadSnapshot[] = writes.map(([tag]) => ({
        tag,
        previous: readTag(tag),
      }));
      document.title = title;
      for (const [tag, value] of writes) writeTag(tag, value);
      if (!restore) return undefined;
      return () => {
        document.title = previousTitle;
        for (const { tag, previous } of snapshots) writeTag(tag, previous);
      };
    }, [title, description, url, noindex]);
  };

  return {
    useDocumentMeta,
    DocumentMetaSink,
    canonicalUrl,
    documentTitle,
    resolveMeta,
  };
}
