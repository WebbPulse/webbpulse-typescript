import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createDocumentMeta,
  type DocumentMeta,
  type DocumentMetaSite,
} from './meta';

const SITE: DocumentMetaSite = {
  name: 'Example',
  origin: 'https://example.com/',
  defaultDescription: 'The default description.',
};

/**
 * Reads a head tag's attribute.
 *
 * @param selector - The tag's selector.
 * @param attribute - The attribute to read.
 * @returns The attribute value, or null when the tag is absent.
 */
function head(selector: string, attribute = 'content'): string | null {
  return document.head.querySelector(selector)?.getAttribute(attribute) ?? null;
}

afterEach(() => {
  document.head.innerHTML = '';
  document.title = '';
});

describe('createDocumentMeta helpers', () => {
  const kit = createDocumentMeta(SITE);

  it('suffixes the site name unless the title already names it', () => {
    expect(kit.documentTitle('Pricing')).toBe('Pricing | Example');
    expect(kit.documentTitle('Example docs')).toBe('Example docs');
    expect(kit.documentTitle()).toBe('Example');
  });

  it('uses a custom title template', () => {
    const custom = createDocumentMeta({
      ...SITE,
      titleTemplate: (title) => (title ? `${title} - Ex` : 'Ex home'),
    });
    expect(custom.documentTitle('Blog')).toBe('Blog - Ex');
    expect(custom.documentTitle()).toBe('Ex home');
  });

  it('normalises canonical paths against the origin', () => {
    expect(kit.canonicalUrl('/')).toBe('https://example.com/');
    expect(kit.canonicalUrl('')).toBe('https://example.com/');
    expect(kit.canonicalUrl('/blog/')).toBe('https://example.com/blog');
    expect(kit.canonicalUrl('blog//')).toBe('https://example.com/blog');
    expect(kit.canonicalUrl('https://other.test/x')).toBe(
      'https://other.test/x'
    );
  });

  it('resolves the default description and drops the canonical for noindex', () => {
    expect(kit.resolveMeta({ title: 'A', description: '' }, '/a/')).toEqual({
      title: 'A | Example',
      description: 'The default description.',
      canonicalUrl: 'https://example.com/a',
      noindex: false,
    });
    expect(
      kit.resolveMeta({ canonicalPath: '/a', noindex: true })
    ).toMatchObject({
      canonicalUrl: null,
      noindex: true,
    });
    expect(kit.resolveMeta({})).toMatchObject({ canonicalUrl: null });
  });
});

describe('useDocumentMeta', () => {
  it('upserts the title, description, social tags and canonical link', () => {
    const existing = document.createElement('meta');
    existing.setAttribute('name', 'description');
    existing.setAttribute('content', 'old');
    document.head.appendChild(existing);
    const { useDocumentMeta } = createDocumentMeta(SITE);

    renderHook(() => {
      useDocumentMeta({
        title: 'Pricing',
        description: 'Plans.',
        canonicalPath: '/pricing/',
      });
    });

    expect(document.title).toBe('Pricing | Example');
    expect(
      document.head.querySelectorAll('meta[name="description"]')
    ).toHaveLength(1);
    expect(head('meta[name="description"]')).toBe('Plans.');
    expect(head('meta[property="og:title"]')).toBe('Pricing | Example');
    expect(head('meta[property="og:description"]')).toBe('Plans.');
    expect(head('meta[property="og:site_name"]')).toBe('Example');
    expect(head('meta[property="og:url"]')).toBe('https://example.com/pricing');
    expect(head('meta[name="twitter:title"]')).toBe('Pricing | Example');
    expect(head('meta[name="twitter:description"]')).toBe('Plans.');
    expect(head('link[rel="canonical"]', 'href')).toBe(
      'https://example.com/pricing'
    );
    expect(head('meta[name="robots"]')).toBeNull();
  });

  it('sets noindex and removes a stale canonical link', () => {
    const { useDocumentMeta } = createDocumentMeta(SITE);
    const home: DocumentMeta = { title: 'Home', canonicalPath: '/' };
    const { rerender } = renderHook(
      (meta: DocumentMeta) => {
        useDocumentMeta(meta);
      },
      { initialProps: home }
    );
    expect(head('link[rel="canonical"]', 'href')).toBe('https://example.com/');

    rerender({ title: 'Missing', noindex: true });

    expect(head('meta[name="robots"]')).toBe('noindex');
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();

    rerender({ title: 'Back', canonicalPath: '/back' });

    expect(head('meta[name="robots"]')).toBeNull();
    expect(head('link[rel="canonical"]', 'href')).toBe(
      'https://example.com/back'
    );
  });

  it('reads the path from usePathname when the page names none', () => {
    let pathname = '/first/';
    const { useDocumentMeta } = createDocumentMeta({
      ...SITE,
      usePathname: () => pathname,
    });
    const { rerender } = renderHook(() => {
      useDocumentMeta({ title: 'Same' });
    });
    expect(head('link[rel="canonical"]', 'href')).toBe(
      'https://example.com/first'
    );

    pathname = '/second';
    rerender();

    expect(head('link[rel="canonical"]', 'href')).toBe(
      'https://example.com/second'
    );
  });

  it('leaves the head as the page set it on unmount by default', () => {
    const { useDocumentMeta } = createDocumentMeta(SITE);
    const { unmount } = renderHook(() => {
      useDocumentMeta({ title: 'Pricing' });
    });
    unmount();
    expect(document.title).toBe('Pricing | Example');
    expect(head('meta[name="description"]')).toBe('The default description.');
  });

  it('restores the previous title and tags on unmount when asked', () => {
    document.title = 'App';
    const description = document.createElement('meta');
    description.setAttribute('name', 'description');
    description.setAttribute('content', 'App description.');
    document.head.appendChild(description);
    const { useDocumentMeta } = createDocumentMeta({
      ...SITE,
      restoreOnUnmount: true,
    });

    const { unmount } = renderHook(() => {
      useDocumentMeta({
        title: 'Pricing',
        description: 'Plans.',
        canonicalPath: '/pricing',
      });
    });
    expect(head('meta[name="description"]')).toBe('Plans.');
    unmount();

    expect(document.title).toBe('App');
    expect(head('meta[name="description"]')).toBe('App description.');
    expect(document.head.querySelector('meta[property="og:title"]')).toBeNull();
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });
});
